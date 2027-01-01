import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CALORIE_RULE_DEFAULTS } from '@workspace/shared';
import goalService from '../services/goalService.js';
import goalRepository from '../models/goalRepository.js';
import weeklyGoalPlanRepository from '../models/weeklyGoalPlanRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import userRepository from '../models/userRepository.js';
import measurementRepository from '../models/measurementRepository.js';
import bmrService from '../services/bmrService.js';
import adaptiveTdeeService from '../services/AdaptiveTdeeService.js';
import calorieRuleHistoryRepository from '../models/calorieRuleHistoryRepository.js';

vi.mock('../services/dietPhaseService.js', () => ({
  loadDietPhasesForCalories: vi.fn(async () => []),
}));
vi.mock('../models/goalRepository.js');
vi.mock('../models/weeklyGoalPlanRepository.js');
vi.mock('../models/goalPresetRepository.js');
vi.mock('../models/userRepository.js');
vi.mock('../models/preferenceRepository.js');
vi.mock('../models/measurementRepository.js');
vi.mock('../models/calorieRuleHistoryRepository.js', () => ({
  default: { getCalorieRuleHistory: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../models/exerciseEntry.js');
vi.mock('../services/bmrService.js');
vi.mock('../services/AdaptiveTdeeService.js');
vi.mock('../services/adaptiveActivityService.js');

const date = '2026-12-14';
const goal = {
  calories: 2000,
  protein: 150,
  carbs: 250,
  fat: 70,
  protein_percentage: 30,
  carbs_percentage: null,
  fat_percentage: null,
  dietary_fiber: 0,
};
const preferences = {
  calorie_goal_adjustment_mode: 'dynamic',
  goal_mode: 'maintain',
  goal_mode_calculation_method: 'manual',
  activity_level: 'not_much',
  timezone: 'UTC',
  breastfeeding_mode: 'exclusive',
  breastfeeding_baby_birth_date: '2026-10-14',
  breastfeeding_kcal_override: null,
};

const goalsFor = async (actorUserId?: string) =>
  (
    await goalService.getUserGoalsForRange('user-1', date, date, true, {
      actorUserId,
      includeCheckin: true,
    })
  )[date] as Record<string, unknown>;

const adaptiveDay = (isFallback: boolean) => {
  vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
    ...preferences,
    goal_mode_calculation_method: 'adaptive',
  });
  vi.mocked(adaptiveTdeeService.calculateAdaptiveTdeeRange).mockResolvedValue({
    [date]: {
      tdee: 2600,
      confidence: 'HIGH',
      isFallback,
      daysOfData: isFallback ? 0 : 30,
      lastCalculated: date,
    },
  });
};

describe('breastfeeding calories (#1929)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(
      calorieRuleHistoryRepository.getCalorieRuleHistory
    ).mockResolvedValue([]);
    vi.mocked(
      weeklyGoalPlanRepository.getActiveWeeklyGoalPlansInRange
    ).mockResolvedValue([]);
    vi.mocked(goalRepository.getGoalsInRange).mockResolvedValue([]);
    vi.mocked(goalRepository.getMostRecentGoalBeforeDate).mockResolvedValue({
      ...goal,
    });
    vi.mocked(userRepository.getUserProfile).mockResolvedValue({
      date_of_birth: '1995-01-01',
      gender: 'female',
    });
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      ...preferences,
    });
    vi.mocked(
      measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate
    ).mockResolvedValue({ entry_date: date, weight: 70, height: 170 });
    vi.mocked(
      measurementRepository.getCheckInMeasurementsByDateRange
    ).mockResolvedValue([]);
    vi.mocked(bmrService.calculateBmr).mockReturnValue(1500);
  });

  it('adds the extra, grows percentage macros and keeps gram macros', async () => {
    expect(await goalsFor('user-1')).toMatchObject({
      calories: 2500,
      protein: (2500 * 0.3) / 4,
      carbs: 250,
      breastfeeding: { status: 'added', addedKcal: 500, stage: 'months0to6' },
    });
  });

  it('cycles calories from a base that includes the extra', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      ...preferences,
      calorie_goal_adjustment_mode: 'fixed',
      calorie_cycling_mode: 'custom',
      calorie_cycling_offsets: [-10, 10, -10, 10, -10, 10, 0],
    });
    expect(await goalsFor('user-1')).toMatchObject({
      calorie_cycling: { status: 'active', baseTarget: 2500 },
    });
  });

  it('adds nothing on a measured adaptive day', async () => {
    adaptiveDay(false);
    expect(await goalsFor('user-1')).toMatchObject({
      calories: 2600,
      breastfeeding: { status: 'included_in_measured', addedKcal: 0 },
    });
  });

  it('adds the extra while adaptive still uses the formula', async () => {
    adaptiveDay(true);
    expect(await goalsFor('user-1')).toMatchObject({
      calories: Math.round(1500 * 1.2) + 500,
    });
  });

  it('leaves a past day recorded with the setting off', async () => {
    vi.mocked(
      calorieRuleHistoryRepository.getCalorieRuleHistory
    ).mockResolvedValue([
      { ...CALORIE_RULE_DEFAULTS, effective_date: '-infinity' },
    ]);
    const goals = await goalsFor('user-1');
    expect(goals).toMatchObject({ calories: 2000 });
    expect(goals).not.toHaveProperty('breastfeeding');
  });

  it('omits the breastfeeding breakdown for someone acting on the owner’s behalf', async () => {
    const goals = await goalsFor('delegate-1');
    expect(goals).toMatchObject({ calories: 2500 });
    expect(goals).not.toHaveProperty('breastfeeding');
    expect(JSON.stringify(goals)).not.toContain('2026-10-14');
  });
});
