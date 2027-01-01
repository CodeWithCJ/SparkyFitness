import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatWorkoutRefuelWeekly,
  workoutRefuelChoices,
  workoutRefuelForDay,
  workoutRefuelStatus,
  workoutRefuelWeeklyKg,
} from '@workspace/shared';
import goalService from '../services/goalService.js';
import preferenceService from '../services/preferenceService.js';
import goalRepository from '../models/goalRepository.js';
import weeklyGoalPlanRepository from '../models/weeklyGoalPlanRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import userRepository from '../models/userRepository.js';
import measurementRepository from '../models/measurementRepository.js';
import bmrService from '../services/bmrService.js';
import adaptiveTdeeService from '../services/AdaptiveTdeeService.js';
import { getDailyActivity } from '../services/adaptiveActivityService.js';
import { workoutsByDay } from './helpers/dailyActivity.js';

vi.mock('../models/goalRepository.js');
vi.mock('../models/weeklyGoalPlanRepository.js');
vi.mock('../models/goalPresetRepository.js');
vi.mock('../models/userRepository.js');
vi.mock('../models/preferenceRepository.js');
vi.mock('../models/measurementRepository.js');
// No diet phases: the calorie maths is exactly as without the feature.
vi.mock('../services/dietPhaseService.js', () => ({
  loadDietPhasesForCalories: vi.fn(async () => []),
}));
vi.mock('../models/calorieRuleHistoryRepository.js', () => ({
  default: { getCalorieRuleHistory: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../models/exerciseEntry.js');
vi.mock('../models/genericHealthRepository.js', () => ({
  getDeviceTotalCaloriesByDateRange: vi.fn().mockResolvedValue([]),
}));
vi.mock('../services/bmrService.js');
vi.mock('../services/AdaptiveTdeeService.js');
vi.mock('../services/adaptiveActivityService.js');

const runDay = '2026-10-20';
const restDay = '2026-10-21';
const adaptive = { calorie_goal_adjustment_mode: 'adaptive' };
const cycling = {
  calorie_cycling_mode: 'custom' as const,
  calorie_cycling_offsets: [-10, 10, -10, 10, -10, 10, 0],
};

describe('workout refuel rule', () => {
  it('adds the percentage of the workouts, whole calories', () => {
    expect(
      workoutRefuelForDay({ ...adaptive, workout_refuel_percentage: 50 }, 405)
    ).toEqual({ percentage: 50, workoutKcal: 405, addedKcal: 203 });
  });

  it.each([
    ['off', { ...adaptive, workout_refuel_percentage: 0 }, 400],
    ['never set', adaptive, 400],
    ['no workout', { ...adaptive, workout_refuel_percentage: 50 }, 0],
    [
      'a mode that already earns back',
      {
        calorie_goal_adjustment_mode: 'dynamic',
        workout_refuel_percentage: 50,
      },
      400,
    ],
    [
      'calorie cycling',
      { ...adaptive, ...cycling, workout_refuel_percentage: 50 },
      400,
    ],
  ])('adds nothing: %s', (_name, rules, kcal) => {
    expect(workoutRefuelForDay(rules, kcal)).toBeNull();
  });

  it('says when it can apply', () => {
    expect(workoutRefuelStatus(adaptive)).toBe('active');
    // Dynamic with the adaptive method already counts average activity.
    expect(
      workoutRefuelStatus({
        calorie_goal_adjustment_mode: 'dynamic',
        goal_mode_calculation_method: 'adaptive',
        adaptive_activity_separate: false,
      })
    ).toBe('active');
    expect(
      workoutRefuelStatus({
        calorie_goal_adjustment_mode: 'dynamic',
        goal_mode_calculation_method: 'adaptive',
        adaptive_activity_separate: true,
      })
    ).toBe('unavailable');
    expect(workoutRefuelStatus({ calorie_goal_adjustment_mode: 'fixed' })).toBe(
      'unavailable'
    );
    expect(workoutRefuelStatus({ ...adaptive, ...cycling })).toBe(
      'paused_cycling'
    );
  });

  it('shows what the example costs a week', () => {
    expect(workoutRefuelWeeklyKg(50)).toBeCloseTo(0.1);
    expect(formatWorkoutRefuelWeekly(50, 'kg', 'en')).toEqual({
      amount: '0.1',
      unit: 'kg',
    });
    expect(formatWorkoutRefuelWeekly(50, 'st_lbs', 'en')).toEqual({
      amount: '0.22',
      unit: 'lbs',
    });
  });

  it('keeps a saved percentage that is not a preset', () => {
    expect(workoutRefuelChoices(50)).toEqual([25, 50, 75]);
    expect(workoutRefuelChoices(60)).toEqual([25, 50, 60, 75]);
  });
});

describe('workout refuel in the day goal', () => {
  const setPreferences = (changes: Record<string, unknown>) =>
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      ...adaptive,
      goal_mode: 'maintain',
      goal_mode_calculation_method: 'manual',
      activity_level: 'not_much',
      timezone: 'UTC',
      ...changes,
    });
  const goals = async () =>
    (await goalService.getUserGoalsForRange(
      'user-1',
      runDay,
      restDay,
      true
    )) as Record<string, Record<string, unknown>>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(
      weeklyGoalPlanRepository.getActiveWeeklyGoalPlansInRange
    ).mockResolvedValue([]);
    vi.mocked(goalRepository.getGoalsInRange).mockResolvedValue([]);
    vi.mocked(goalRepository.getMostRecentGoalBeforeDate).mockResolvedValue({
      calories: 2200,
      protein: 150,
      carbs: 250,
      fat: 60,
      protein_percentage: 30,
      carbs_percentage: 50,
      fat_percentage: 20,
      dietary_fiber: 0,
    });
    vi.mocked(userRepository.getUserProfile).mockResolvedValue({
      date_of_birth: '1990-01-01',
      gender: 'male',
    });
    vi.mocked(
      measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate
    ).mockResolvedValue({ entry_date: runDay, weight: 80, height: 178 });
    vi.mocked(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).mockResolvedValue([]);
    vi.mocked(bmrService.calculateBmr).mockReturnValue(1800);
    const measured = {
      tdee: 2500,
      confidence: 'HIGH' as const,
      isFallback: false,
      daysOfData: 30,
      lastCalculated: runDay,
    };
    vi.mocked(adaptiveTdeeService.calculateAdaptiveTdeeRange).mockResolvedValue(
      { [runDay]: measured, [restDay]: measured }
    );
    vi.mocked(getDailyActivity).mockResolvedValue(
      workoutsByDay([[runDay, 400]])
    );
  });

  it.each([
    ['percentage macros', {}],
    [
      'gram macros',
      {
        protein_percentage: null,
        carbs_percentage: null,
        fat_percentage: null,
      },
    ],
  ])('raises only the workout day, in carbs: %s', async (_name, macros) => {
    const base = await goalRepository.getMostRecentGoalBeforeDate(
      'user-1',
      runDay
    );
    vi.mocked(goalRepository.getMostRecentGoalBeforeDate).mockResolvedValue({
      ...base,
      ...macros,
    });
    setPreferences({});
    const off = await goals();
    expect(getDailyActivity).not.toHaveBeenCalled();
    expect(off[runDay]?.workout_refuel).toBeUndefined();

    setPreferences({ workout_refuel_percentage: 50 });
    const on = await goals();
    expect(on[runDay]?.workout_refuel).toEqual({
      percentage: 50,
      workoutKcal: 400,
      addedKcal: 200,
    });
    expect(on[runDay]?.calories).toBe(Number(off[runDay]?.calories) + 200);
    expect(Number(on[runDay]?.carbs) - Number(off[runDay]?.carbs)).toBeCloseTo(
      50
    );
    expect(on[runDay]?.protein).toBe(off[runDay]?.protein);
    expect(on[runDay]?.fat).toBe(off[runDay]?.fat);
    expect(on[restDay]).toEqual(off[restDay]);
  });

  it('leaves an unset carb target unset', async () => {
    vi.mocked(goalRepository.getMostRecentGoalBeforeDate).mockResolvedValue({
      calories: 2200,
      protein: 150,
      carbs: null,
      fat: 60,
    });
    setPreferences({ workout_refuel_percentage: 50 });
    const day = (await goals())[runDay];
    expect(day?.workout_refuel).toBeDefined();
    expect(day?.carbs || null).toBeNull();
  });

  it('does not count exercise twice with the exercise macro setting on', async () => {
    setPreferences({ workout_refuel_percentage: 50 });
    const alone = await goals();
    setPreferences({
      workout_refuel_percentage: 50,
      adjust_macros_with_exercise: true,
    });
    expect((await goals())[runDay]).toEqual(alone[runDay]);
  });
});

describe('workout refuel preference', () => {
  it.each([-1, 101, 12.5])('rejects %s', async (value) => {
    await expect(
      preferenceService.updateUserPreferences('user-1', 'user-1', {
        workout_refuel_percentage: value,
      })
    ).rejects.toMatchObject({ status: 400 });
  });
});
