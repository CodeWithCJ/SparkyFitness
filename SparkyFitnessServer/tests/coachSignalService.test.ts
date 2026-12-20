import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getNutritionData: vi.fn(),
  getUserGoalsForRange: vi.fn(),
  resolveWaterTotalsForDate: vi.fn(),
  getRecentExerciseSessions: vi.fn(),
  resolveZonesForUser: vi.fn(),
  getSleepHistory: vi.fn(),
  getTrainingLoad: vi.fn(),
  getRecentWeights: vi.fn(),
  getLoggedDates: vi.fn(),
  getUserPreferences: vi.fn(),
  getPersonalRecordMatrix: vi.fn(),
  getTrainingReview: vi.fn(),
  getOverview: vi.fn(),
  getHabitHistory: vi.fn(),
  getCheckinsForDate: vi.fn(),
  getStepsForDay: vi.fn(),
  countSymptomDays: vi.fn(),
  getManualMoodDays: vi.fn(),
}));

vi.mock('../models/reportRepository.js', () => ({
  default: { getNutritionData: mocks.getNutritionData },
}));
vi.mock('../services/goalService.js', () => ({
  default: { getUserGoalsForRange: mocks.getUserGoalsForRange },
}));
vi.mock('../services/hydrationTotalsService.js', () => ({
  default: { resolveWaterTotalsForDate: mocks.resolveWaterTotalsForDate },
}));
vi.mock('../models/coachSignalRepository.js', () => ({
  default: {
    getRecentExerciseSessions: mocks.getRecentExerciseSessions,
    getStepsForDay: mocks.getStepsForDay,
    countSymptomDays: mocks.countSymptomDays,
  },
}));
vi.mock('../models/compareRepository.js', () => ({
  default: { getManualMoodDays: mocks.getManualMoodDays },
}));
vi.mock('../services/heartRateZoneService.js', () => ({
  default: { resolveZonesForUser: mocks.resolveZonesForUser },
}));
vi.mock('../models/sleepScienceRepository.js', () => ({
  default: { getSleepHistory: mocks.getSleepHistory },
}));
vi.mock('../services/reportService.js', () => ({
  default: { getTrainingLoad: mocks.getTrainingLoad },
}));
vi.mock('../models/engagementRepository.js', () => ({
  default: {
    getRecentWeights: mocks.getRecentWeights,
    getLoggedDates: mocks.getLoggedDates,
  },
}));
vi.mock('../models/preferenceRepository.js', () => ({
  default: { getUserPreferences: mocks.getUserPreferences },
}));
vi.mock('../services/exerciseStatsService.js', () => ({
  default: { getPersonalRecordMatrix: mocks.getPersonalRecordMatrix },
}));
vi.mock('../services/trainingReviewService.js', () => ({
  getTrainingReview: mocks.getTrainingReview,
}));
vi.mock('../services/cycleService.js', () => ({
  default: { getOverview: mocks.getOverview },
}));
vi.mock('../models/habitRepository.js', () => ({
  default: { getHabitHistory: mocks.getHabitHistory },
}));
vi.mock('../models/moodRepository.js', () => ({
  default: { getCheckinsForDate: mocks.getCheckinsForDate },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import { getCoachSignals } from '../services/coachSignalService.js';
import { addDays, instantToDay } from '@workspace/shared';

const NOW = new Date('2026-11-25T18:05:00Z');
const day = (offset: number) =>
  new Date(Date.UTC(2026, 10, 25 + offset)).toISOString().slice(0, 10);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getNutritionData.mockResolvedValue([]);
  mocks.getUserGoalsForRange.mockResolvedValue({});
  mocks.resolveWaterTotalsForDate.mockResolvedValue({ water_ml: 0 });
  mocks.getRecentExerciseSessions.mockResolvedValue([]);
  mocks.resolveZonesForUser.mockResolvedValue({
    floors: [100, 120, 140, 160, 180],
  });
  mocks.getSleepHistory.mockResolvedValue([]);
  mocks.getTrainingLoad.mockResolvedValue({ ratio: null });
  mocks.getRecentWeights.mockResolvedValue([]);
  mocks.getLoggedDates.mockResolvedValue([]);
  mocks.getUserPreferences.mockResolvedValue({ goal_mode: 'maintain' });
  mocks.getPersonalRecordMatrix.mockResolvedValue({
    cardioPRs: [],
    strength1RMs: [],
  });
  mocks.getCheckinsForDate.mockResolvedValue([]);
});

const options = { prSinceDay: '2026-11-25' };

describe('percent of goal', () => {
  it('works out today’s share of each goal, and null where there is no goal', async () => {
    mocks.getNutritionData.mockResolvedValue([
      {
        date: day(0),
        calories: 1150,
        protein: 90,
        carbs: 100,
        dietary_fiber: 10,
      },
    ]);
    mocks.getUserGoalsForRange.mockResolvedValue({
      [day(0)]: {
        calories: 2300,
        protein: 150,
        carbs: 0,
        dietary_fiber: 30,
        water_goal_ml: 2000,
      },
    });
    mocks.resolveWaterTotalsForDate.mockResolvedValue({ water_ml: 500 });
    const signals = await getCoachSignals('u1', 'UTC', NOW, options);
    expect(signals).toMatchObject({
      calories_pct_of_goal: 50,
      protein_pct_of_goal: 60,
      carbs_pct_of_goal: null,
      fiber_pct_of_goal: 33,
      water_pct_of_goal: 25,
    });
  });

  it('counts a day with no food as 0%, not unknown', async () => {
    mocks.getUserGoalsForRange.mockResolvedValue({
      [day(0)]: { calories: 2000 },
    });
    expect((await getCoachSignals('u1', 'UTC', NOW)).calories_pct_of_goal).toBe(
      0
    );
  });
});

describe('workouts', () => {
  const row = (over: object) => ({
    id: 'e',
    exercise_name: 'Back squat',
    category: 'Strength',
    notes: null,
    entry_date: day(-1),
    entry_time: '18:00:00',
    record_timezone: null,
    duration_minutes: 50,
    avg_heart_rate: null,
    workout_effort: null,
    provider_name: null,
    detail_data: null,
    exercise_source_id: null,
    ...over,
  });

  it('counts the hours since the last strength workout and since hard cardio', async () => {
    mocks.getRecentExerciseSessions.mockResolvedValue([
      row({}),
      row({
        id: 'r',
        exercise_name: 'Running',
        category: 'Cardio',
        entry_date: day(0),
        entry_time: '07:00:00',
        avg_heart_rate: 170,
      }),
    ]);
    const signals = await getCoachSignals('u1', 'UTC', NOW);
    expect(mocks.getRecentExerciseSessions).toHaveBeenCalledWith(
      'u1',
      day(-3),
      day(1)
    );
    expect(signals.hours_since_strength).toBe(24.1);
    expect(signals.hours_since_hard_cardio).toBe(11.1);
  });

  it('does not count an easy run as hard, nor a device summary as a workout', async () => {
    mocks.getRecentExerciseSessions.mockResolvedValue([
      row({
        exercise_name: 'Running',
        category: 'Cardio',
        avg_heart_rate: 110,
      }),
      row({
        id: 'p',
        exercise_name: 'Active Calories',
        duration_minutes: 1440,
      }),
    ]);
    const signals = await getCoachSignals('u1', 'UTC', NOW);
    expect(signals.hours_since_hard_cardio).toBeNull();
    expect(signals.hours_since_strength).toBeNull();
  });

  it('counts a high effort rating as hard', async () => {
    mocks.getRecentExerciseSessions.mockResolvedValue([
      row({ exercise_name: 'Running', category: 'Cardio', workout_effort: 8 }),
    ]);
    expect(
      (await getCoachSignals('u1', 'UTC', NOW)).hours_since_hard_cardio
    ).not.toBeNull();
  });

  it('uses same-day set, session-finish, or creation timestamps when entry_time is null', async () => {
    // 2026-11-25 18:05 UTC; yesterday's morning lift at 08:30 UTC has no entry_time.
    mocks.getRecentExerciseSessions.mockResolvedValue([
      row({
        entry_time: null,
        first_set_at: new Date('2026-11-24T08:35:00Z'),
        session_finished_at: new Date('2026-11-24T09:05:00Z'),
        created_at: new Date('2026-11-24T08:15:00Z'),
      }),
    ]);
    expect((await getCoachSignals('u1', 'UTC', NOW)).hours_since_strength).toBe(
      33.5
    );

    // Without per-set timestamps, prefers same-day session finish over noon.
    mocks.getRecentExerciseSessions.mockResolvedValue([
      row({
        entry_time: null,
        first_set_at: null,
        session_finished_at: new Date('2026-11-24T09:05:00Z'),
        created_at: new Date('2026-11-24T08:15:00Z'),
      }),
    ]);
    expect((await getCoachSignals('u1', 'UTC', NOW)).hours_since_strength).toBe(
      33
    );

    // Without session finish, uses same-day created_at so a morning lift is visible before noon.
    const morningNow = new Date('2026-11-25T10:30:00Z');
    mocks.getRecentExerciseSessions.mockResolvedValue([
      row({
        entry_date: day(0),
        entry_time: null,
        first_set_at: null,
        session_finished_at: null,
        created_at: new Date('2026-11-25T08:30:00Z'),
      }),
    ]);
    expect(
      (await getCoachSignals('u1', 'UTC', morningNow)).hours_since_strength
    ).toBe(2);

    // A backfilled entry logged on a different day falls back to noon on entry_date.
    mocks.getRecentExerciseSessions.mockResolvedValue([
      row({
        entry_date: day(-1),
        entry_time: null,
        first_set_at: null,
        session_finished_at: null,
        created_at: new Date('2026-11-25T17:00:00Z'),
      }),
    ]);
    expect((await getCoachSignals('u1', 'UTC', NOW)).hours_since_strength).toBe(
      30.1
    );
  });

  it('ignores untouched prefilled workout-plan entries even when created earlier today', async () => {
    const morningNow = new Date('2026-11-25T09:00:00Z');
    mocks.getRecentExerciseSessions.mockResolvedValue([
      row({
        entry_date: day(0),
        entry_time: null,
        first_set_at: null,
        session_finished_at: null,
        created_at: new Date('2026-11-25T08:30:00Z'),
        source: 'workout_plan',
        edited: false,
        sets: [{ completed_at: null, started_at: null }],
        session: {
          source: 'workout_plan',
          finished_at: null,
          edited: false,
          has_plan_assignment: true,
          sets: [{ completed_at: null, started_at: null }],
        },
      }),
    ]);
    expect(
      (await getCoachSignals('u1', 'UTC', morningNow)).hours_since_strength
    ).toBeNull();
  });
});

describe('sleep and load', () => {
  /** One night per day, newest first, the newest ending `skip` days before
   * NOW's day. */
  const nights = (hours: number[], skip = 0) =>
    hours.map((h, i) => ({
      entry_date: addDays(instantToDay(NOW, 'UTC'), -(i + skip)),
      wake_time: `${addDays(instantToDay(NOW, 'UTC'), -(i + skip))}T07:00:00Z`,
      duration_in_seconds: h * 3600,
      timeAsleepHours: h,
    }));
  it('compares last night with the nights before it, in minutes', async () => {
    mocks.getSleepHistory.mockResolvedValue(nights([5, 7, 7, 7, 7]));
    mocks.getTrainingLoad.mockResolvedValue({ ratio: 1.456 });
    const signals = await getCoachSignals('u1', 'UTC', NOW);
    expect(signals.sleep_minutes_vs_avg).toBe(-120);
    expect(signals.training_load_ratio).toBe(1.46);
  });

  it('gives no comparison with fewer than four nights', async () => {
    mocks.getSleepHistory.mockResolvedValue(nights([5, 7]));
    expect(
      (await getCoachSignals('u1', 'UTC', NOW)).sleep_minutes_vs_avg
    ).toBeNull();
  });

  it('gives no comparison while last night is not recorded yet', async () => {
    // The newest night ended yesterday morning, not this morning.
    mocks.getSleepHistory.mockResolvedValue(nights([5, 7, 7, 7, 7], 1));
    expect(
      (await getCoachSignals('u1', 'UTC', NOW)).sleep_minutes_vs_avg
    ).toBeNull();
  });

  it('takes the night from its wake-up time, not the day it is dated', async () => {
    // A manual entry is dated by its bedtime, the evening before.
    const [last, ...before] = nights([5, 7, 7, 7, 7]);
    mocks.getSleepHistory.mockResolvedValue([
      { ...last, entry_date: '2026-11-24' },
      ...before.map((night) => ({
        ...night,
        entry_date: addDays(night.entry_date, -1),
      })),
    ]);
    expect((await getCoachSignals('u1', 'UTC', NOW)).sleep_minutes_vs_avg).toBe(
      -120
    );
  });

  it('reads a day’s main sleep, not a nap logged on the same day', async () => {
    mocks.getSleepHistory.mockResolvedValue([
      {
        entry_date: '2026-11-25',
        duration_in_seconds: 1800,
        bedtime: '2026-11-25T13:00:00Z',
        wake_time: '2026-11-25T13:30:00Z',
        timeAsleepHours: 0.5,
      },
      ...nights([5, 7, 7, 7, 7]),
    ]);
    expect((await getCoachSignals('u1', 'UTC', NOW)).sleep_minutes_vs_avg).toBe(
      -120
    );
  });

  it('does not read a nap alone as last night', async () => {
    mocks.getSleepHistory.mockResolvedValue([
      {
        entry_date: '2026-11-25',
        duration_in_seconds: 1800,
        bedtime: '2026-11-25T13:00:00Z',
        wake_time: '2026-11-25T13:30:00Z',
        timeAsleepHours: 0.5,
      },
      ...nights([7, 7, 7], 1),
    ]);
    expect(
      (await getCoachSignals('u1', 'UTC', NOW)).sleep_minutes_vs_avg
    ).toBeNull();
  });
});

describe('weight trend', () => {
  const weights = (newest: number, oldest: number) => [
    { weight: newest },
    { weight: (newest + oldest) / 2 },
    { weight: oldest },
  ];
  it.each([
    ['cut', weights(79, 80), 'toward'],
    ['cut', weights(81, 80), 'away'],
    ['bulk', weights(81, 80), 'toward'],
    ['cut', weights(80.1, 80.2), 'flat'],
  ])('reads %s with %j as %s', async (goal_mode, rows, expected) => {
    mocks.getUserPreferences.mockResolvedValue({ goal_mode });
    mocks.getRecentWeights.mockResolvedValue(rows);
    expect(
      (await getCoachSignals('u1', 'UTC', NOW)).weight_trend_direction
    ).toBe(expected);
  });

  it('is unknown with no direction to head, or too few weigh-ins', async () => {
    mocks.getRecentWeights.mockResolvedValue(weights(79, 80));
    expect(
      (await getCoachSignals('u1', 'UTC', NOW)).weight_trend_direction
    ).toBeNull();
    mocks.getUserPreferences.mockResolvedValue({ goal_mode: 'cut' });
    mocks.getRecentWeights.mockResolvedValue([{ weight: 80 }]);
    expect(
      (await getCoachSignals('u1', 'UTC', NOW)).weight_trend_direction
    ).toBeNull();
  });
});

describe('logging', () => {
  it('counts days since the last log and the streak', async () => {
    mocks.getLoggedDates.mockResolvedValue([
      { entry_date: day(-1) },
      { entry_date: day(-2) },
      { entry_date: day(-3) },
    ]);
    const signals = await getCoachSignals('u1', 'UTC', NOW);
    expect(mocks.getLoggedDates).toHaveBeenCalledWith('u1');
    expect(signals.days_since_last_log).toBe(1);
    expect(signals.logging_streak_days).toBe(3);
  });

  it('does not cap logging streaks at 61 days and reports gaps beyond 60 days', async () => {
    mocks.getLoggedDates.mockResolvedValue(
      Array.from({ length: 90 }, (_, i) => ({ entry_date: day(-i) }))
    );
    const streakSignals = await getCoachSignals('u1', 'UTC', NOW);
    expect(streakSignals.logging_streak_days).toBe(90);
    expect(streakSignals.days_since_last_log).toBe(0);

    mocks.getLoggedDates.mockResolvedValue([{ entry_date: day(-90) }]);
    const gapSignals = await getCoachSignals('u1', 'UTC', NOW);
    expect(gapSignals.logging_streak_days).toBe(0);
    expect(gapSignals.days_since_last_log).toBe(90);
  });

  it('ignores future-dated entries when computing streak and gap', async () => {
    mocks.getLoggedDates.mockResolvedValue([
      { entry_date: day(2) },
      { entry_date: day(1) },
      { entry_date: day(-1) },
      { entry_date: day(-2) },
    ]);
    const signals = await getCoachSignals('u1', 'UTC', NOW);
    expect(signals.days_since_last_log).toBe(1);
    expect(signals.logging_streak_days).toBe(2);
  });

  it('is null days with nothing logged', async () => {
    expect(
      (await getCoachSignals('u1', 'UTC', NOW)).days_since_last_log
    ).toBeNull();
  });
});

describe('optional signals', () => {
  it('counts personal records set since the day asked', async () => {
    mocks.getPersonalRecordMatrix.mockResolvedValue({
      cardioPRs: [{ achievedAt: day(0) }, { achievedAt: day(-30) }],
      strength1RMs: [{ achievedAt: `${day(0)}T10:00:00Z` }],
    });
    expect(
      (await getCoachSignals('u1', 'UTC', NOW, options))
        .new_prs_since_last_checkin
    ).toBe(2);
    expect(
      (await getCoachSignals('u1', 'UTC', NOW)).new_prs_since_last_checkin
    ).toBeUndefined();
  });

  it('counts goal streaks ending yesterday, stopping at the first miss', async () => {
    mocks.getNutritionData.mockResolvedValue([
      { date: day(-1), protein: 150, calories: 2300 },
      { date: day(-2), protein: 160, calories: 2400 },
      { date: day(-3), protein: 100, calories: 2300 },
      { date: day(-4), protein: 150, calories: 2300 },
    ]);
    mocks.getUserGoalsForRange.mockImplementation(async () =>
      Object.fromEntries(
        [-1, -2, -3, -4].map((d) => [day(d), { protein: 150, calories: 2300 }])
      )
    );
    const signals = await getCoachSignals('u1', 'UTC', NOW, {
      includeGoalStreaks: true,
    });
    expect(signals.protein_goal_hit_streak_days).toBe(2);
    // 2400 of 2300 is within 10%.
    expect(signals.calorie_goal_hit_streak_days).toBe(4);
    // One call for today's nutrition and one 14-day chunk for goal streaks.
    expect(mocks.getNutritionData).toHaveBeenCalledTimes(2);
  });

  it('walks back past 14 days when a goal streak is still open', async () => {
    const nutritionDays = new Map(
      Array.from({ length: 20 }, (_, i) => {
        const offset = -(i + 1);
        return [
          day(offset),
          {
            date: day(offset),
            protein: 150,
            calories: i < 16 ? 2300 : 1800,
          },
        ];
      })
    );
    mocks.getNutritionData.mockImplementation(
      async (_userId: string, from: string, to: string) =>
        [...nutritionDays.values()].filter(
          (row) => row.date >= from && row.date <= to
        )
    );
    mocks.getUserGoalsForRange.mockImplementation(
      async (_userId: string, from: string, to: string) => {
        const out: Record<string, { protein: number; calories: number }> = {};
        for (const [date] of nutritionDays) {
          if (date >= from && date <= to) {
            out[date] = { protein: 150, calories: 2300 };
          }
        }
        return out;
      }
    );

    const signals = await getCoachSignals('u1', 'UTC', NOW, {
      includeGoalStreaks: true,
    });
    expect(signals.protein_goal_hit_streak_days).toBe(20);
    expect(signals.calorie_goal_hit_streak_days).toBe(16);
    expect(mocks.getNutritionData).toHaveBeenCalledWith(
      'u1',
      day(-14),
      day(-1),
      []
    );
    expect(mocks.getNutritionData).toHaveBeenCalledWith(
      'u1',
      day(-42),
      day(-15),
      []
    );
    // Goal lookup on chunk 2 is narrowed to the contiguous logged tail (-20..-15).
    expect(mocks.getUserGoalsForRange).toHaveBeenCalledWith(
      'u1',
      day(-20),
      day(-15),
      true
    );
  });

  it('caps goal streaks at 366 days and skips goal lookups when no nutrition is logged', async () => {
    // Empty chunk: goal lookup for streak range is skipped (only today's goal is fetched).
    const emptySignals = await getCoachSignals('u1', 'UTC', NOW, {
      includeGoalStreaks: true,
    });
    expect(emptySignals.protein_goal_hit_streak_days).toBe(0);
    expect(emptySignals.calorie_goal_hit_streak_days).toBe(0);
    expect(mocks.getUserGoalsForRange).toHaveBeenCalledTimes(1);
    expect(mocks.getUserGoalsForRange).toHaveBeenCalledWith(
      'u1',
      day(0),
      day(0),
      true
    );

    vi.clearAllMocks();
    mocks.resolveWaterTotalsForDate.mockResolvedValue({ water_ml: 0 });
    mocks.getRecentExerciseSessions.mockResolvedValue([]);
    mocks.resolveZonesForUser.mockResolvedValue({
      floors: [100, 120, 140, 160, 180],
    });
    mocks.getSleepHistory.mockResolvedValue([]);
    mocks.getTrainingLoad.mockResolvedValue({ ratio: null });
    mocks.getRecentWeights.mockResolvedValue([]);
    mocks.getLoggedDates.mockResolvedValue([]);
    mocks.getUserPreferences.mockResolvedValue({ goal_mode: 'maintain' });
    mocks.getCheckinsForDate.mockResolvedValue([]);

    mocks.getNutritionData.mockImplementation(
      async (_userId: string, from: string, to: string) => {
        const rows: { date: string; protein: number; calories: number }[] = [];
        for (let offset = 1; offset <= 400; offset++) {
          const d = day(-offset);
          if (d >= from && d <= to) {
            rows.push({ date: d, protein: 150, calories: 2300 });
          }
        }
        return rows;
      }
    );
    mocks.getUserGoalsForRange.mockImplementation(
      async (_userId: string, from: string, to: string) => {
        const out: Record<string, { protein: number; calories: number }> = {};
        for (let offset = 0; offset <= 400; offset++) {
          const d = day(-offset);
          if (d >= from && d <= to) {
            out[d] = { protein: 150, calories: 2300 };
          }
        }
        return out;
      }
    );

    const capped = await getCoachSignals('u1', 'UTC', NOW, {
      includeGoalStreaks: true,
    });
    expect(capped.protein_goal_hit_streak_days).toBe(366);
    expect(capped.calorie_goal_hit_streak_days).toBe(366);
  });

  it('counts stalled lifts only once there is enough training to judge', async () => {
    mocks.getTrainingReview.mockResolvedValue({
      enoughData: true,
      stalls: [{}, {}],
    });
    expect(
      (await getCoachSignals('u1', 'UTC', NOW, { includeStalls: true }))
        .stalled_lifts
    ).toBe(2);
    mocks.getTrainingReview.mockResolvedValue({
      enoughData: false,
      stalls: [{}],
    });
    expect(
      (await getCoachSignals('u1', 'UTC', NOW, { includeStalls: true }))
        .stalled_lifts
    ).toBeNull();
  });

  it('gives today’s steps as a share of the steps goal', async () => {
    mocks.getUserGoalsForRange.mockResolvedValue({
      [day(0)]: { target_steps: 8000 },
    });
    mocks.getStepsForDay.mockResolvedValue(3000);
    const signals = await getCoachSignals('u1', 'UTC', NOW, {
      includeSteps: true,
    });
    expect(mocks.getStepsForDay).toHaveBeenCalledWith('u1', day(0));
    expect(signals.steps_pct_of_goal).toBe(38);
  });

  it.each([
    ['no steps recorded today', null, 8000],
    ['no steps goal', 3000, null],
    ['a steps goal of 0', 3000, 0],
  ])('does not know the steps share with %s', async (_name, steps, goal) => {
    mocks.getUserGoalsForRange.mockResolvedValue({
      [day(0)]: { target_steps: goal },
    });
    mocks.getStepsForDay.mockResolvedValue(steps);
    const signals = await getCoachSignals('u1', 'UTC', NOW, {
      includeSteps: true,
    });
    expect(signals.steps_pct_of_goal).toBeNull();
  });

  const moods = (...values: [offset: number, mood: number | null][]) =>
    values.map(([offset, mood]) => ({
      day: day(offset),
      mood,
      energy: null,
      focus: null,
    }));

  it('compares today’s mood with the average of the 14 days before', async () => {
    mocks.getManualMoodDays.mockResolvedValue(
      moods([-9, 60], [-4, 80], [-1, 70], [0, 42])
    );
    const signals = await getCoachSignals('u1', 'UTC', NOW, {
      includeMoodTrend: true,
    });
    expect(mocks.getManualMoodDays).toHaveBeenCalledWith(
      'u1',
      day(-14),
      day(0)
    );
    expect(signals.mood_pct_of_avg).toBe(60);
  });

  it.each([
    ['no mood today', moods([-3, 60], [-2, 80], [-1, 70])],
    [
      'a check-in without a mood today',
      moods([-3, 60], [-2, 80], [-1, 70], [0, null]),
    ],
    [
      'fewer than three days to compare with',
      moods([-3, null], [-2, 80], [-1, 70], [0, 40]),
    ],
  ])('gives no mood comparison with %s', async (_name, rows) => {
    mocks.getManualMoodDays.mockResolvedValue(rows);
    const signals = await getCoachSignals('u1', 'UTC', NOW, {
      includeMoodTrend: true,
    });
    expect(signals.mood_pct_of_avg).toBeNull();
  });

  it('counts symptom days over today and the 6 days before, in the person’s zone', async () => {
    mocks.countSymptomDays.mockResolvedValue(3);
    const signals = await getCoachSignals('u1', 'Asia/Tokyo', NOW, {
      includeSymptoms: true,
    });
    // 18:05 UTC on the 25th is already the 26th in Tokyo.
    expect(mocks.countSymptomDays).toHaveBeenCalledWith('u1', day(-5), day(1));
    expect(signals.symptom_days_last_7).toBe(3);
  });

  it('does not read steps, the mood history or symptoms unless asked', async () => {
    const signals = await getCoachSignals('u1', 'UTC', NOW);
    expect(mocks.getStepsForDay).not.toHaveBeenCalled();
    expect(mocks.getManualMoodDays).not.toHaveBeenCalled();
    expect(mocks.countSymptomDays).not.toHaveBeenCalled();
    expect(signals).not.toHaveProperty('steps_pct_of_goal');
    expect(signals).not.toHaveProperty('mood_pct_of_avg');
    expect(signals).not.toHaveProperty('symptom_days_last_7');
  });

  it('flags a mood check-in today', async () => {
    expect((await getCoachSignals('u1', 'UTC', NOW)).mood_checkin_today).toBe(
      0
    );
    mocks.getCheckinsForDate.mockResolvedValue([{}]);
    expect((await getCoachSignals('u1', 'UTC', NOW)).mood_checkin_today).toBe(
      1
    );
  });

  it('reads the focus habit: done today, and its full streak beyond 61 days', async () => {
    mocks.getHabitHistory.mockResolvedValue([
      ...Array.from({ length: 80 }, (_, i) => ({
        value: 'true',
        entry_date: day(-i),
      })),
      { value: 'false', entry_date: day(-80) },
    ]);
    const signals = await getCoachSignals('u1', 'UTC', NOW, {
      focusHabitId: 'h1',
    });
    expect(mocks.getHabitHistory).toHaveBeenCalledWith(
      'u1',
      'h1',
      undefined,
      day(0)
    );
    expect(signals.focus_habit_done_today).toBe(1);
    expect(signals.focus_habit_streak_days).toBe(80);
  });

  it('gives the cycle phase only when the hub knows it', async () => {
    mocks.getOverview.mockResolvedValue({ phase: 'luteal' });
    expect(
      (await getCoachSignals('u1', 'UTC', NOW, { includeCycle: true }))
        .cycle_phase
    ).toBe('luteal');
    mocks.getOverview.mockResolvedValue({ phase: 'unknown' });
    expect(
      (await getCoachSignals('u1', 'UTC', NOW, { includeCycle: true }))
        .cycle_phase
    ).toBeNull();
    expect(
      (await getCoachSignals('u1', 'UTC', NOW)).cycle_phase
    ).toBeUndefined();
  });

  it('leaves one part’s signals out when it fails, not the whole snapshot', async () => {
    mocks.getSleepHistory.mockRejectedValue(new Error('db'));
    mocks.getLoggedDates.mockResolvedValue([{ entry_date: day(-1) }]);
    const signals = await getCoachSignals('u1', 'UTC', NOW);
    expect(signals.sleep_minutes_vs_avg).toBeUndefined();
    expect(signals.logging_streak_days).toBe(1);
  });
});
