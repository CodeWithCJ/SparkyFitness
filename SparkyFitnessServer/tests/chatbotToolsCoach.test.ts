import { vi, beforeEach, describe, expect, it } from 'vitest';
import { todayInZone, type InsightFinding } from '@workspace/shared';
import { buildCoachTools } from '../ai/tools/coachTools.js';
import coachRepository from '../models/coachRepository.js';
import { getInsights } from '../services/insightsService.js';
import { actorUserIdFor } from '../db/poolManager.js';
import reportRepository from '../models/reportRepository.js';
import { getResolvedExerciseCaloriesTotal } from '../services/exerciseCalorieRangeService.js';
import goalService from '../services/goalService.js';
import syncedDataService from '../services/syncedDataService.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';

vi.mock('../models/coachRepository', () => ({
  default: {
    getNutritionAggregates: vi.fn(),
    getHeartVitalsInRange: vi.fn(),
    getExerciseAggregates: vi.fn(),
    getLatestWeightInRange: vi.fn(),
    getWaterIntakeTotal: vi.fn(),
    getWeightSeries: vi.fn(),
    getDailyCalorieSeries: vi.fn(),
    get30DayFoodAggregates: vi.fn(),
    get30DayExerciseAggregates: vi.fn(),
    get30DayMoodAggregates: vi.fn(),
    get30DaySleepAggregates: vi.fn(),
    get30DayWeightSeries: vi.fn(),
    getFrequentHighProteinFoods: vi.fn(),
  },
}));
vi.mock('../services/insightsService', () => ({ getInsights: vi.fn() }));
vi.mock('../db/poolManager', () => ({
  actorUserIdFor: vi.fn((userId: string) => userId),
}));
vi.mock('../models/reportRepository', () => ({
  default: {
    getDailyNutritionTotalsRange: vi.fn(),
  },
}));
vi.mock('../models/symptomRepository', () => ({
  default: {
    listSymptomEntries: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock('../services/exerciseCalorieRangeService', () => ({
  getResolvedExerciseCaloriesRange: vi.fn(),
  getResolvedExerciseCaloriesTotal: vi.fn(),
}));
vi.mock('../services/goalService', () => ({
  default: {
    getUserGoals: vi.fn(),
    getUserGoalsForRange: vi.fn(),
  },
}));
vi.mock('../services/syncedDataService', () => ({
  default: {
    getSyncedSources: vi.fn(),
  },
}));
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));

const opts = toolOpts;
const DB_ERROR_TEXT =
  'Error [DB_ERROR]: A database error occurred.\n\nSuggestion: Do NOT retry the same call — it will fail the same way. Tell the user what failed and stop.';

let tools: ReturnType<typeof buildCoachTools>;

beforeEach(() => {
  vi.mocked(coachRepository.getHeartVitalsInRange).mockResolvedValue({
    avg_resting_heart_rate: null,
    avg_hrv: null,
    avg_workout_heart_rate: null,
  });
  // These fixtures contain no device "Active Calories" row, so the resolved total and
  // the raw SUM agree. Tracking the repo mock keeps every existing golden intact while
  // routing the tool through the resolver it now uses.
  vi.mocked(getResolvedExerciseCaloriesTotal).mockImplementation(async () => {
    const agg = await coachRepository.getExerciseAggregates('', '', '');
    return Number(agg.total_calories_burned) || 0;
  });
  vi.clearAllMocks();
  vi.mocked(reportRepository.getDailyNutritionTotalsRange).mockResolvedValue(
    []
  );
  vi.mocked(goalService.getUserGoalsForRange).mockResolvedValue({});
  vi.mocked(syncedDataService.getSyncedSources).mockResolvedValue([]);
  tools = buildCoachTools('user-1', 'UTC');
});

describe('sparky_get_health_summary', () => {
  it('renders nutrition, fitness, vitals, and hydration as JSON', async () => {
    vi.mocked(coachRepository.getNutritionAggregates).mockResolvedValue({
      entry_count: 21,
    });
    // Two logged days. The averages are per day, not per entry: 21 entries
    // would give a protein "average" of about 9 g.
    vi.mocked(reportRepository.getDailyNutritionTotalsRange).mockResolvedValue([
      {
        entry_date: '2026-06-01',
        calories: 1000.4,
        protein: 90,
        carbs: 200,
        fat: 60,
      },
      {
        entry_date: '2026-06-03',
        calories: 1500,
        protein: 107.53,
        carbs: 220.25,
        fat: 70.87,
      },
    ]);
    vi.mocked(coachRepository.getExerciseAggregates).mockResolvedValue({
      total_calories_burned: '3200',
      workout_count: 5,
    });
    vi.mocked(coachRepository.getLatestWeightInRange).mockResolvedValue({
      weight: '81.5',
      entry_date: '2026-06-07',
    });
    vi.mocked(coachRepository.getWaterIntakeTotal).mockResolvedValue({
      total_water: '14000',
    });

    const result = await tools.sparky_get_health_summary.execute!(
      { start_date: '2026-06-01', end_date: '2026-06-07' },
      opts
    );

    expect(result).toBe(
      '# Health Summary\n\n' +
        JSON.stringify(
          {
            period: { start_date: '2026-06-01', end_date: '2026-06-07' },
            nutrition: {
              total_calories: 2500,
              days_logged: 2,
              avg_daily_calories: 1250,
              avg_daily_protein: 98.8,
              avg_daily_carbs: 210.1,
              avg_daily_fat: 65.4,
              entry_count: 21,
            },
            fitness: {
              total_calories_burned: 3200,
              workout_count: 5,
            },
            vitals: {
              latest_weight: { weight: 81.5, date: '2026-06-07' },
              avg_resting_heart_rate: null,
              avg_hrv_ms: null,
              avg_workout_heart_rate: null,
            },
            hydration: {
              total_water_ml: 14000,
            },
          },
          null,
          2
        )
    );
    expect(coachRepository.getNutritionAggregates).toHaveBeenCalledWith(
      'user-1',
      '2026-06-01',
      '2026-06-07'
    );
    expect(reportRepository.getDailyNutritionTotalsRange).toHaveBeenCalledWith(
      'user-1',
      '2026-06-01',
      '2026-06-07'
    );
    expect(coachRepository.getWaterIntakeTotal).toHaveBeenCalledWith(
      'user-1',
      '2026-06-01',
      '2026-06-07'
    );
  });

  it('renders a pg local-midnight Date weight date as a calendar-day string', async () => {
    vi.mocked(coachRepository.getNutritionAggregates).mockResolvedValue({
      entry_count: 0,
    });
    vi.mocked(coachRepository.getExerciseAggregates).mockResolvedValue({
      total_calories_burned: '0',
      workout_count: 0,
    });
    vi.mocked(coachRepository.getLatestWeightInRange).mockResolvedValue({
      weight: '81.5',
      entry_date: new Date(2026, 5, 10),
    });
    vi.mocked(coachRepository.getWaterIntakeTotal).mockResolvedValue({
      total_water: '0',
    });

    const result = await tools.sparky_get_health_summary.execute!(
      { start_date: '2026-06-10' },
      opts
    );

    expect(result).toBe(
      '# Health Summary\n\n' +
        JSON.stringify(
          {
            period: { start_date: '2026-06-10', end_date: '2026-06-10' },
            nutrition: {
              total_calories: 0,
              days_logged: 0,
              avg_daily_calories: 0,
              avg_daily_protein: 0,
              avg_daily_carbs: 0,
              avg_daily_fat: 0,
              entry_count: 0,
            },
            fitness: {
              total_calories_burned: 0,
              workout_count: 0,
            },
            vitals: {
              latest_weight: { weight: 81.5, date: '2026-06-10' },
              avg_resting_heart_rate: null,
              avg_hrv_ms: null,
              avg_workout_heart_rate: null,
            },
            hydration: {
              total_water_ml: 0,
            },
          },
          null,
          2
        )
    );
  });

  it('defaults end_date to start_date and renders a null latest weight', async () => {
    vi.mocked(coachRepository.getNutritionAggregates).mockResolvedValue({
      entry_count: 0,
    });
    vi.mocked(coachRepository.getExerciseAggregates).mockResolvedValue({
      total_calories_burned: '0',
      workout_count: 0,
    });
    vi.mocked(coachRepository.getLatestWeightInRange).mockResolvedValue(null);
    vi.mocked(coachRepository.getWaterIntakeTotal).mockResolvedValue({
      total_water: '0',
    });

    const result = await tools.sparky_get_health_summary.execute!(
      { start_date: '2026-06-10' },
      opts
    );

    expect(result).toBe(
      '# Health Summary\n\n' +
        JSON.stringify(
          {
            period: { start_date: '2026-06-10', end_date: '2026-06-10' },
            nutrition: {
              total_calories: 0,
              days_logged: 0,
              avg_daily_calories: 0,
              avg_daily_protein: 0,
              avg_daily_carbs: 0,
              avg_daily_fat: 0,
              entry_count: 0,
            },
            fitness: {
              total_calories_burned: 0,
              workout_count: 0,
            },
            vitals: {
              latest_weight: null,
              avg_resting_heart_rate: null,
              avg_hrv_ms: null,
              avg_workout_heart_rate: null,
            },
            hydration: {
              total_water_ml: 0,
            },
          },
          null,
          2
        )
    );
    expect(coachRepository.getLatestWeightInRange).toHaveBeenCalledWith(
      'user-1',
      '2026-06-10',
      '2026-06-10'
    );
  });

  it('defaults to today when start_date is missing', async () => {
    vi.mocked(coachRepository.getNutritionAggregates).mockResolvedValue({
      calories: 2000,
      protein: 150,
      carbs: 200,
      fat: 70,
    });
    vi.mocked(coachRepository.getExerciseAggregates).mockResolvedValue({
      workouts: 1,
      active_calories: 300,
      duration_minutes: 45,
    });
    vi.mocked(coachRepository.getLatestWeightInRange).mockResolvedValue({
      weight: 75,
    });
    vi.mocked(coachRepository.getWaterIntakeTotal).mockResolvedValue({
      water_ml: 2000,
    });

    const result = await tools.sparky_get_health_summary.execute!(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      {} as any,
      opts
    );

    expect(result).toContain('Health Summary');
  });

  it('includes resting heart rate, HRV and workout heart rate in vitals', async () => {
    vi.mocked(coachRepository.getNutritionAggregates).mockResolvedValue({
      total_calories: '0',
      avg_protein: '0',
      avg_carbs: '0',
      avg_fat: '0',
      entry_count: 0,
    });
    vi.mocked(coachRepository.getExerciseAggregates).mockResolvedValue({
      total_calories_burned: '0',
      workout_count: 0,
    });
    vi.mocked(coachRepository.getLatestWeightInRange).mockResolvedValue(null);
    vi.mocked(coachRepository.getWaterIntakeTotal).mockResolvedValue({
      total_water: '0',
    });
    vi.mocked(coachRepository.getHeartVitalsInRange).mockResolvedValue({
      avg_resting_heart_rate: '52.3333',
      avg_hrv: '68.25',
      avg_workout_heart_rate: '141',
    });

    const result = await tools.sparky_get_health_summary.execute!(
      { start_date: '2026-06-01', end_date: '2026-06-07' },
      opts
    );

    expect(result).toContain('"avg_resting_heart_rate": 52.3');
    expect(result).toContain('"avg_hrv_ms": 68.3');
    expect(result).toContain('"avg_workout_heart_rate": 141');
    expect(coachRepository.getHeartVitalsInRange).toHaveBeenCalledWith(
      'user-1',
      '2026-06-01',
      '2026-06-07'
    );
  });

  it('maps repository failures to DB_ERROR', async () => {
    vi.mocked(coachRepository.getNutritionAggregates).mockRejectedValue(
      new Error('boom')
    );

    const result = await tools.sparky_get_health_summary.execute!(
      { start_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(DB_ERROR_TEXT);
  });
});

describe('sparky_analyze_trends', () => {
  it('classifies a small weight change as stable and averages calories', async () => {
    vi.mocked(coachRepository.getWeightSeries).mockResolvedValue([
      { entry_date: '2026-06-01', weight: '80.0' },
      { entry_date: '2026-06-07', weight: '80.3' },
    ]);
    vi.mocked(coachRepository.getDailyCalorieSeries).mockResolvedValue([
      { entry_date: '2026-06-01', daily_calories: '2000' },
      { entry_date: '2026-06-02', daily_calories: '2100' },
    ]);

    const result = await tools.sparky_analyze_trends.execute!(
      { days: 14 },
      opts
    );

    expect(result).toBe(
      '# Trend Analysis\n\n' +
        JSON.stringify(
          {
            period_days: 14,
            weight: {
              trend: 'stable',
              data_points: 2,
              entries: [
                { date: '2026-06-01', weight: 80 },
                { date: '2026-06-07', weight: 80.3 },
              ],
            },
            calories: {
              average_daily: 2050,
              data_points: 2,
              entries: [
                { date: '2026-06-01', calories: 2000 },
                { date: '2026-06-02', calories: 2100 },
              ],
            },
          },
          null,
          2
        )
    );
    expect(coachRepository.getWeightSeries).toHaveBeenCalledWith(
      'user-1',
      14,
      todayInZone('UTC')
    );
    expect(coachRepository.getDailyCalorieSeries).toHaveBeenCalledWith(
      'user-1',
      14,
      todayInZone('UTC')
    );
  });

  it('classifies a falling series as decreasing', async () => {
    vi.mocked(coachRepository.getWeightSeries).mockResolvedValue([
      { entry_date: '2026-06-01', weight: '82' },
      { entry_date: '2026-06-07', weight: '80.5' },
    ]);
    vi.mocked(coachRepository.getDailyCalorieSeries).mockResolvedValue([]);

    const result = await tools.sparky_analyze_trends.execute!(
      { days: 7 },
      opts
    );

    expect(result).toContain('"trend": "decreasing"');
  });

  it('defaults days to 7 and reports insufficient data with no entries', async () => {
    vi.mocked(coachRepository.getWeightSeries).mockResolvedValue([]);
    vi.mocked(coachRepository.getDailyCalorieSeries).mockResolvedValue([]);

    const result = await tools.sparky_analyze_trends.execute!(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      {} as any,
      opts
    );

    expect(result).toBe(
      '# Trend Analysis\n\n' +
        JSON.stringify(
          {
            period_days: 7,
            weight: {
              trend: 'insufficient_data',
              data_points: 0,
              entries: [],
            },
            calories: {
              average_daily: 0,
              data_points: 0,
              entries: [],
            },
          },
          null,
          2
        )
    );
    expect(coachRepository.getWeightSeries).toHaveBeenCalledWith(
      'user-1',
      7,
      todayInZone('UTC')
    );
  });

  it('maps repository failures to DB_ERROR', async () => {
    vi.mocked(coachRepository.getWeightSeries).mockRejectedValue(
      new Error('boom')
    );

    const result = await tools.sparky_analyze_trends.execute!(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      {} as any,
      opts
    );

    expect(result).toBe(DB_ERROR_TEXT);
  });
});

describe('sparky_get_30_day_trends', () => {
  it('renders all five trend sections with unit conversions', async () => {
    vi.mocked(coachRepository.get30DayFoodAggregates).mockResolvedValue({
      days_logged: 12,
      avg_daily_calories: '2150.6',
      avg_daily_protein: '95.25',
    });
    vi.mocked(coachRepository.get30DayExerciseAggregates).mockResolvedValue({
      total_workouts: 8,
      active_days: 6,
      total_calories_burned: '2400',
    });
    // The 30-day tool resolves over its own window rather than reusing the range
    // aggregate; no device summary in this fixture, so the two agree.
    vi.mocked(getResolvedExerciseCaloriesTotal).mockResolvedValue(2400);
    vi.mocked(coachRepository.get30DayMoodAggregates).mockResolvedValue({
      entries: 10,
      // Stored on the 10-100 scale; surfaced to the model as 7.4/10.
      avg_mood: '74.4',
    });
    vi.mocked(coachRepository.get30DaySleepAggregates).mockResolvedValue({
      entries: 9,
      avg_duration_seconds: '27000',
      avg_sleep_score: '82.6',
    });
    vi.mocked(coachRepository.get30DayWeightSeries).mockResolvedValue([
      { entry_date: '2026-05-20', weight: '82' },
      { entry_date: '2026-06-05', weight: '81.2' },
    ]);
    vi.mocked(syncedDataService.getSyncedSources).mockResolvedValue([
      {
        source: 'HealthKit',
        totalCount: 40,
        byTable: { sleep_entries: 40 },
        lastWrittenAt: new Date('2026-06-10T06:30:00Z'),
      },
    ]);

    const result = await tools.sparky_get_30_day_trends.execute!(
      { end_date: '2026-06-10' },
      opts
    );

    expect(result).toBe(
      '# 30-Day Trends\n\n' +
        JSON.stringify(
          {
            period: { end_date: '2026-06-10', days: 30 },
            food: {
              days_logged: 12,
              avg_daily_calories: 2151,
              avg_daily_protein: 95.3,
            },
            adherence: {
              calories: { goal: null, days_compared: 0, days_within_10pct: 0 },
              protein: { goal: null, days_compared: 0, days_met: 0 },
            },
            exercise: {
              total_workouts: 8,
              active_days: 6,
              total_calories_burned: 2400,
            },
            mood: {
              entries: 10,
              avg_mood: 7.4,
            },
            sleep: {
              entries: 9,
              avg_duration_hours: 7.5,
              avg_sleep_score: 83,
            },
            symptoms: {
              entries_logged: 0,
              symptom_days: 0,
              episodes: 0,
            },
            biometrics: {
              weight_entries: 2,
              weights: [
                { date: '2026-05-20', weight: 82 },
                { date: '2026-06-05', weight: 81.2 },
              ],
            },
            sync: [{ source: 'HealthKit', last_written: '2026-06-10T06:30' }],
          },
          null,
          2
        )
    );
    expect(coachRepository.get30DayFoodAggregates).toHaveBeenCalledWith(
      'user-1',
      '2026-06-10'
    );
  });

  it('defaults end_date to today (UTC)', async () => {
    vi.mocked(coachRepository.get30DayFoodAggregates).mockResolvedValue({
      days_logged: 0,
      avg_daily_calories: '0',
      avg_daily_protein: '0',
    });
    vi.mocked(coachRepository.get30DayExerciseAggregates).mockResolvedValue({
      total_workouts: 0,
      active_days: 0,
      total_calories_burned: '0',
    });
    vi.mocked(coachRepository.get30DayMoodAggregates).mockResolvedValue({
      entries: 0,
      avg_mood: '0',
    });
    vi.mocked(coachRepository.get30DaySleepAggregates).mockResolvedValue({
      entries: 0,
      avg_duration_seconds: '0',
      avg_sleep_score: '0',
    });
    vi.mocked(coachRepository.get30DayWeightSeries).mockResolvedValue([]);

    const result = (await tools.sparky_get_30_day_trends.execute!(
      {},
      opts
    )) as string;

    expect(coachRepository.get30DayFoodAggregates).toHaveBeenCalledWith(
      'user-1',
      todayInZone('UTC')
    );
    // The repository coalesces to 0 for "no entries". Scaling keeps that; the
    // score conversion would floor it to 1 and invent a mood nobody logged.
    const parsed = JSON.parse(result.replace('# 30-Day Trends\n\n', ''));
    expect(parsed.mood).toEqual({ entries: 0, avg_mood: 0 });
  });

  function mockEmpty30DayAggregates() {
    vi.mocked(getResolvedExerciseCaloriesTotal).mockResolvedValue(0);
    vi.mocked(coachRepository.get30DayFoodAggregates).mockResolvedValue({
      days_logged: 0,
      avg_daily_calories: '0',
      avg_daily_protein: '0',
    });
    vi.mocked(coachRepository.get30DayExerciseAggregates).mockResolvedValue({
      total_workouts: 0,
      active_days: 0,
      total_calories_burned: '0',
    });
    vi.mocked(coachRepository.get30DayMoodAggregates).mockResolvedValue({
      entries: 0,
      avg_mood: '0',
    });
    vi.mocked(coachRepository.get30DaySleepAggregates).mockResolvedValue({
      entries: 0,
      avg_duration_seconds: '0',
      avg_sleep_score: '0',
    });
    vi.mocked(coachRepository.get30DayWeightSeries).mockResolvedValue([]);
  }

  async function trendsFor(args: Record<string, unknown>) {
    const result = (await tools.sparky_get_30_day_trends.execute!(
      args,
      opts
    )) as string;
    return JSON.parse(result.replace('# 30-Day Trends\n\n', ''));
  }

  it("counts each logged day against that day's calorie and protein goal", async () => {
    mockEmpty30DayAggregates();
    vi.mocked(reportRepository.getDailyNutritionTotalsRange).mockResolvedValue([
      // 10% under 2000: inside. Protein exactly on goal: met.
      {
        entry_date: '2026-06-06',
        calories: '1800',
        protein: '120',
        food_entry_count: '1',
      },
      // 11% over: outside. Protein short.
      {
        entry_date: '2026-06-07',
        calories: '2220',
        protein: '119.9',
        food_entry_count: '1',
      },
      // Supplements only: calories from a supplement, but no food entry.
      {
        entry_date: '2026-06-08',
        calories: '100',
        protein: '20',
        food_entry_count: '0',
      },
      // The goal changed on 06-09: 2500 is inside 10% of 2400. No protein goal.
      {
        entry_date: '2026-06-09',
        calories: '2500',
        protein: '150',
        food_entry_count: '1',
      },
    ]);
    vi.mocked(goalService.getUserGoalsForRange).mockResolvedValue({
      '2026-06-06': { calories: 2000, protein: 120 },
      '2026-06-07': { calories: 2000, protein: 120 },
      '2026-06-08': { calories: 2000, protein: 120 },
      '2026-06-09': { calories: 2400, protein: 0 },
    });

    const parsed = await trendsFor({ end_date: '2026-06-09' });

    expect(parsed.adherence).toEqual({
      calories: { goal: 2400, days_compared: 3, days_within_10pct: 2 },
      protein: { goal: null, days_compared: 2, days_met: 1 },
    });
    // Same window and per-day rows sparky_get_nutrition_summary reads, and
    // the goals the diary shows (adjusted), as sparky_manage_goals get_goals.
    expect(reportRepository.getDailyNutritionTotalsRange).toHaveBeenCalledWith(
      'user-1',
      '2026-05-11',
      '2026-06-09'
    );
    expect(goalService.getUserGoalsForRange).toHaveBeenCalledWith(
      'user-1',
      '2026-05-11',
      '2026-06-09',
      true
    );
  });

  it('keeps a day exactly 10% off the goal inside, despite float rounding', async () => {
    mockEmpty30DayAggregates();
    vi.mocked(reportRepository.getDailyNutritionTotalsRange).mockResolvedValue([
      // 10% of 2002 is 200.2: 1801.8 sits on the boundary.
      {
        entry_date: '2026-06-07',
        calories: '1801.8',
        protein: '0',
        food_entry_count: '1',
      },
      {
        entry_date: '2026-06-08',
        calories: '1801.81',
        protein: '0',
        food_entry_count: '1',
      },
      {
        entry_date: '2026-06-09',
        calories: '1801.79',
        protein: '0',
        food_entry_count: '1',
      },
    ]);
    vi.mocked(goalService.getUserGoalsForRange).mockResolvedValue({
      '2026-06-07': { calories: 2002 },
      '2026-06-08': { calories: 2002 },
      '2026-06-09': { calories: 2002 },
    });

    const parsed = await trendsFor({ end_date: '2026-06-09' });

    expect(parsed.adherence.calories).toEqual({
      goal: 2002,
      days_compared: 3,
      days_within_10pct: 2,
    });
  });

  it('counts a protein total a float hair under the goal as met', async () => {
    mockEmpty30DayAggregates();
    vi.mocked(reportRepository.getDailyNutritionTotalsRange).mockResolvedValue([
      // 0.1 + 0.2 style noise from serving-scaled sums.
      {
        entry_date: '2026-06-08',
        calories: '2000',
        protein: String(119.99999999999999),
        food_entry_count: '1',
      },
      {
        entry_date: '2026-06-09',
        calories: '2000',
        protein: '119.99',
        food_entry_count: '1',
      },
    ]);
    vi.mocked(goalService.getUserGoalsForRange).mockResolvedValue({
      '2026-06-08': { calories: 2000, protein: 120 },
      '2026-06-09': { calories: 2000, protein: 120 },
    });

    const parsed = await trendsFor({ end_date: '2026-06-09' });

    expect(parsed.adherence.protein).toEqual({
      goal: 120,
      days_compared: 2,
      days_met: 1,
    });
  });

  it('leaves today out of adherence while it is still going', async () => {
    mockEmpty30DayAggregates();
    const today = todayInZone('UTC');
    vi.mocked(reportRepository.getDailyNutritionTotalsRange).mockResolvedValue([
      {
        entry_date: today,
        calories: '400',
        protein: '20',
        food_entry_count: '1',
      },
    ]);
    vi.mocked(goalService.getUserGoalsForRange).mockResolvedValue({
      [today]: { calories: 2000, protein: 120 },
    });

    const parsed = await trendsFor({});

    expect(parsed.adherence).toEqual({
      calories: { goal: 2000, days_compared: 0, days_within_10pct: 0 },
      protein: { goal: 120, days_compared: 0, days_met: 0 },
    });
  });

  it('returns null adherence and sync instead of failing when they cannot be read', async () => {
    mockEmpty30DayAggregates();
    vi.mocked(goalService.getUserGoalsForRange).mockRejectedValue(
      new Error('goals boom')
    );
    vi.mocked(syncedDataService.getSyncedSources).mockRejectedValue(
      new Error('sync boom')
    );

    const parsed = await trendsFor({ end_date: '2026-06-09' });

    expect(parsed.adherence).toBeNull();
    expect(parsed.sync).toBeNull();
    expect(parsed.food.days_logged).toBe(0);
  });

  it('maps repository failures to DB_ERROR', async () => {
    vi.mocked(coachRepository.get30DayFoodAggregates).mockRejectedValue(
      new Error('boom')
    );

    const result = await tools.sparky_get_30_day_trends.execute!({}, opts);

    expect(result).toBe(DB_ERROR_TEXT);
  });
});

const finding: InsightFinding = {
  thing: { kind: 'routine', id: 'r1', name: 'Evening stretch' },
  outcome: 'timeAsleep',
  timing: 1,
  split: 'yesNo',
  with: { count: 18, mean: 7.4 },
  without: { count: 22, mean: 7 },
  difference: 0.4,
};

describe('sparky_detect_patterns', () => {
  const run = () =>
    tools.sparky_detect_patterns.execute!(
      { days: 30 },
      opts
    ) as Promise<string>;

  it('returns the tested findings in readable units', async () => {
    vi.mocked(getInsights).mockResolvedValue({
      through: '2026-06-10',
      tested: 20,
      findings: [finding],
      needed: [
        {
          thing: { kind: 'metric', key: 'alcohol' },
          reason: 'with',
          more: 2,
        },
      ],
    });

    const parsed = JSON.parse(
      (await run()).replace('# Pattern Detection\n\n', '')
    );

    expect(getInsights).toHaveBeenCalledWith('user-1');
    expect(parsed.period_days).toBe(90);
    expect(parsed.pairs_tested).toBe(20);
    expect(parsed.findings).toEqual([
      {
        summary:
          'On days with Evening stretch, the following night, time asleep averaged 24 min higher (18 days against 22).',
        thing: 'Evening stretch',
        outcome: 'time asleep',
        unit: 'min',
        average_with: 444,
        average_without: 420,
        days_with: 18,
        days_without: 22,
      },
    ]);
    expect(parsed.still_needed).toEqual([
      'more alcohol needs 2 more days with it.',
    ]);
    expect(parsed.note).toContain('does not mean one causes the other');
  });

  it('tells the model not to invent a pattern when none is strong enough', async () => {
    vi.mocked(getInsights).mockResolvedValue({
      through: '2026-06-10',
      tested: 3,
      findings: [],
      needed: [],
    });

    const parsed = JSON.parse(
      (await run()).replace('# Pattern Detection\n\n', '')
    );

    expect(parsed.findings).toEqual([]);
    expect(parsed.note).toContain('Do not infer one');
  });

  it('refuses someone acting for the owner', async () => {
    vi.mocked(actorUserIdFor).mockReturnValueOnce('someone-else');

    const result = await run();

    expect(result).toContain('only available to the account owner');
    expect(getInsights).not.toHaveBeenCalled();
  });

  it('maps failures to DB_ERROR', async () => {
    vi.mocked(getInsights).mockRejectedValue(new Error('boom'));

    expect(await run()).toBe(DB_ERROR_TEXT);
  });
});

describe('sparky_generate_coaching_plan', () => {
  it('estimates TDEE from 14-day trends and applies the weight_loss deficit', async () => {
    vi.mocked(coachRepository.getWeightSeries).mockResolvedValue([
      { entry_date: '2026-05-28', weight: '80' },
      { entry_date: '2026-06-10', weight: '81' },
    ]);
    vi.mocked(coachRepository.getDailyCalorieSeries).mockResolvedValue(
      [
        '2026-06-04',
        '2026-06-05',
        '2026-06-06',
        '2026-06-07',
        '2026-06-08',
        '2026-06-09',
        '2026-06-10',
      ].map((d) => ({ entry_date: d, daily_calories: '2400' }))
    );
    vi.mocked(coachRepository.getFrequentHighProteinFoods).mockResolvedValue([
      { food_name: 'Chicken Breast', frequency: '12' },
      { food_name: 'Greek Yogurt', frequency: '8' },
    ]);

    const result = await tools.sparky_generate_coaching_plan.execute!(
      { goal: 'weight_loss', target_weight: 75 },
      opts
    );

    // avg 2400 kcal; +1kg over 14 days -> daily balance (1*6000)/14 = 429 -> TDEE 1971;
    // weight_loss deficit -> 1471 target.
    expect(result).toBe(
      '# Coaching Plan\n\n' +
        JSON.stringify(
          {
            goal: 'weight_loss',
            current_estimated_tdee: 1971,
            recommended_targets: {
              daily_calories: 1471,
              protein_grams: 110,
              carbs_grams: 147,
              fat_grams: 49,
            },
            shopping_list_suggestions: ['Chicken Breast', 'Greek Yogurt'],
            coaching_insight:
              'Your weight is currently trending up. To hit your weight loss goal, we need to bring daily calories down to 1471.',
          },
          null,
          2
        )
    );
    expect(coachRepository.getWeightSeries).toHaveBeenCalledWith(
      'user-1',
      14,
      todayInZone('UTC')
    );
    expect(coachRepository.getDailyCalorieSeries).toHaveBeenCalledWith(
      'user-1',
      14,
      todayInZone('UTC')
    );
  });

  it('falls back to a 2200 TDEE and the default maintenance goal', async () => {
    vi.mocked(coachRepository.getWeightSeries).mockResolvedValue([]);
    vi.mocked(coachRepository.getDailyCalorieSeries).mockResolvedValue([]);
    vi.mocked(coachRepository.getFrequentHighProteinFoods).mockResolvedValue(
      []
    );

    const result = await tools.sparky_generate_coaching_plan.execute!(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      {} as any,
      opts
    );

    expect(result).toBe(
      '# Coaching Plan\n\n' +
        JSON.stringify(
          {
            goal: 'maintenance',
            current_estimated_tdee: 2200,
            recommended_targets: {
              daily_calories: 2200,
              protein_grams: 165,
              carbs_grams: 220,
              fat_grams: 73,
            },
            shopping_list_suggestions: [],
            coaching_insight:
              'You are on the right track for your maintenance goal.',
          },
          null,
          2
        )
    );
  });

  it('maps repository failures to DB_ERROR', async () => {
    vi.mocked(coachRepository.getWeightSeries).mockRejectedValue(
      new Error('boom')
    );

    const result = await tools.sparky_generate_coaching_plan.execute!(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      {} as any,
      opts
    );

    expect(result).toBe(DB_ERROR_TEXT);
  });
});
