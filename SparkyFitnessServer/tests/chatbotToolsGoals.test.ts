import { vi, beforeEach, describe, expect, it } from 'vitest';
import { todayInZone } from '@workspace/shared';
import { buildGoalTools } from '../ai/tools/goalTools.js';
import goalService from '../services/goalService.js';
import goalRepository from '../models/goalRepository.js';
import nutrientGoalPreferenceService from '../services/nutrientGoalPreferenceService.js';
import customNutrientService from '../services/customNutrientService.js';
import onboardingService from '../services/onboardingService.js';
import preferenceService from '../services/preferenceService.js';
import { actorUserIdFor } from '../db/poolManager.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';
import { isToolErrorText } from '../ai/tools/errors.js';
import {
  manageGoalsInput,
  manageGoalsSchema,
} from '../ai/tools/schemas/goals.js';

vi.mock('../services/goalService', () => ({
  default: {
    getUserGoals: vi.fn(),
    manageGoalTimeline: vi.fn(),
  },
}));
vi.mock('../models/goalRepository', () => ({
  default: {
    getGoalTimeline: vi.fn(),
  },
}));
vi.mock('../services/nutrientGoalPreferenceService', () => ({
  default: {
    getEffectiveGoalTypes: vi.fn(),
    validateGoalPreferenceChanges: vi.fn(),
    setGoalPreferences: vi.fn(),
  },
}));
vi.mock('../services/customNutrientService', () => ({
  default: { getCustomNutrients: vi.fn() },
}));
vi.mock('../services/onboardingService', () => ({
  default: { setTargetWeight: vi.fn() },
}));
vi.mock('../services/preferenceService', () => ({
  default: { getUserPreferences: vi.fn() },
}));
vi.mock('../db/poolManager', () => ({
  actorUserIdFor: vi.fn((id: string) => id),
}));
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));

const opts = toolOpts;
const DB_ERROR_TEXT =
  'Error [DB_ERROR]: A database error occurred.\n\nSuggestion: Do NOT retry the same call — it will fail the same way. Tell the user what failed and stop.';

let tools: ReturnType<typeof buildGoalTools>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(
    nutrientGoalPreferenceService.getEffectiveGoalTypes
  ).mockResolvedValue({});
  vi.mocked(nutrientGoalPreferenceService.setGoalPreferences).mockReset();
  vi.mocked(
    nutrientGoalPreferenceService.validateGoalPreferenceChanges
  ).mockReset();
  vi.mocked(goalService.manageGoalTimeline).mockReset();
  vi.mocked(customNutrientService.getCustomNutrients).mockResolvedValue(
    ['Iodine', 'Magnesium', 'Omega3', 'Zinc'].map((name) => ({ name })) as never
  );
  vi.mocked(actorUserIdFor).mockImplementation((id: string) => id);
  vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
    default_weight_unit: 'kg',
  } as never);
  tools = buildGoalTools('user-1', 'UTC');
});

describe('sparky_manage_goals', () => {
  it('get_goals renders the goals for an explicit date', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2100,
      protein: 160,
      carbs: 240,
      fat: 70,
      water_goal_ml: 2200,
      saturated_fat: 20,
    });

    const result = await tools.sparky_manage_goals.execute!(
      { action: 'get_goals', target_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      '### Goals for 2026-06-01\n\n' +
        '- **Calories:** 2100 kcal\n' +
        '- **Protein:** 160g\n' +
        '- **Carbs:** 240g\n' +
        '- **Fat:** 70g\n' +
        '- **Water:** 2200ml\n' +
        '- **Saturated fat:** 20g\n'
    );
    expect(goalService.getUserGoals).toHaveBeenCalledWith(
      'user-1',
      '2026-06-01',
      undefined,
      true
    );
  });

  it('get_goals defaults to today (UTC) and prints the date', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      protein: 150,
      carbs: 250,
      fat: 67,
      water_goal_ml: 1920,
    });

    const result = await tools.sparky_manage_goals.execute!(
      { action: 'get_goals' },
      opts
    );

    expect(result).toBe(
      '### Goals for 2026-06-01 (today)\n\n' +
        '- **Calories:** 2000 kcal\n' +
        '- **Protein:** 150g\n' +
        '- **Carbs:** 250g\n' +
        '- **Fat:** 67g\n' +
        '- **Water:** 1920ml\n'
    );
    expect(goalService.getUserGoals).toHaveBeenCalledWith(
      'user-1',
      '2026-06-01',
      undefined,
      true
    );
    vi.useRealTimers();
  });

  it('set_goals applies MCP defaults for omitted fields and cascades', async () => {
    vi.mocked(goalService.manageGoalTimeline).mockResolvedValue({
      message: 'ok',
    });
    // Mock existing goals to provide defaults for omitted fields
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      protein: 150,
      carbs: 250,
      fat: 67,
      water_goal_ml: 2000,
    });
    const result = await tools.sparky_manage_goals.execute!(
      { action: 'set_goals', start_date: '2026-06-15', calories: 2200 },
      opts
    );
    expect(result).toBe('✅ Goals set successfully starting from 2026-06-15.');
    expect(goalService.manageGoalTimeline).toHaveBeenCalledWith('user-1', {
      p_start_date: '2026-06-15',
      p_cascade: true,
      p_calories: 2200,
      p_protein: 150,
      p_carbs: 250,
      p_fat: 67,
      p_water_goal_ml: 2000,
      p_saturated_fat: undefined,
      p_polyunsaturated_fat: undefined,
      p_monounsaturated_fat: undefined,
      p_trans_fat: undefined,
      p_cholesterol: undefined,
      p_sodium: undefined,
      p_potassium: undefined,
      p_dietary_fiber: undefined,
      p_sugars: undefined,
      p_vitamin_a: undefined,
      p_vitamin_c: undefined,
      p_calcium: undefined,
      p_iron: undefined,
      custom_nutrients: undefined,
    });
  });

  it('get_goals lists steps, micronutrient and custom goals that are set', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      target_steps: 8000,
      saturated_fat: 20,
      polyunsaturated_fat: 10,
      monounsaturated_fat: 25,
      trans_fat: 1,
      cholesterol: 300,
      sodium: 2300,
      potassium: 0,
      dietary_fiber: 30,
      sugars: 50,
      vitamin_a: 900,
      vitamin_c: 90,
      calcium: 1000,
      iron: null,
      custom_nutrients: { Omega3: 1.6666666666666667, Zinc: null },
    });
    const result = await tools.sparky_manage_goals.execute!(
      { action: 'get_goals', target_date: '2026-06-01' },
      opts
    );
    expect(result).toBe(
      '### Goals for 2026-06-01\n\n' +
        '- **Calories:** 2000 kcal\n' +
        '- **Steps:** 8000\n' +
        '- **Saturated fat:** 20g\n' +
        '- **Polyunsaturated fat:** 10g\n' +
        '- **Monounsaturated fat:** 25g\n' +
        '- **Trans fat:** 1g\n' +
        '- **Cholesterol:** 300 mg\n' +
        '- **Sodium:** 2300 mg\n' +
        '- **Fiber:** 30g\n' +
        '- **Sugars:** 50g\n' +
        '- **Vitamin A:** 900 µg\n' +
        '- **Vitamin C:** 90 mg\n' +
        '- **Calcium:** 1000 mg\n' +
        '- **Omega3:** 1.7\n'
    );
  });

  it('get_goals leaves out a steps goal of 0', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      target_steps: 0,
    });
    const result = await tools.sparky_manage_goals.execute!(
      { action: 'get_goals', target_date: '2026-06-01' },
      opts
    );
    expect(result).toBe(
      '### Goals for 2026-06-01\n\n- **Calories:** 2000 kcal\n'
    );
  });

  // The cascade deletes the goals in the next six months before inserting the
  // new row, so a steps goal that is not passed on ends up empty.
  it('set_goals keeps the steps goal', async () => {
    vi.mocked(goalService.manageGoalTimeline).mockResolvedValue({
      message: 'ok',
    });
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      target_steps: 9000,
    });
    await tools.sparky_manage_goals.execute!(
      { action: 'set_goals', start_date: '2026-06-15', calories: 2200 },
      opts
    );
    expect(goalService.manageGoalTimeline).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ p_calories: 2200, p_target_steps: 9000 })
    );
  });

  it('set_goals keeps the steps goal for a past start date', async () => {
    vi.mocked(goalService.manageGoalTimeline).mockResolvedValue({
      message: 'ok',
    });
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      target_steps: 9000,
    });
    await tools.sparky_manage_goals.execute!(
      { action: 'set_goals', start_date: '2020-01-01', calories: 2200 },
      opts
    );
    expect(goalService.manageGoalTimeline).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        p_start_date: '2020-01-01',
        p_target_steps: 9000,
      })
    );
  });

  it('set_goals passes on an empty steps goal as empty', async () => {
    vi.mocked(goalService.manageGoalTimeline).mockResolvedValue({
      message: 'ok',
    });
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      target_steps: null,
    });
    await tools.sparky_manage_goals.execute!(
      { action: 'set_goals', start_date: '2026-06-15', calories: 2200 },
      opts
    );
    expect(
      vi.mocked(goalService.manageGoalTimeline).mock.calls[0][1]
    ).toHaveProperty('p_target_steps', null);
  });

  // set_goals has no parameters for the exercise targets, the macro/meal
  // percentages or custom meal percentages. manageGoalTimeline treats a missing
  // value as "set to 0/null" (cleanNumber), so they must be carried over from the
  // existing goals -- the web UI always sends them.
  it('set_goals keeps exercise targets and meal/macro percentages it has no parameters for', async () => {
    vi.mocked(goalService.manageGoalTimeline).mockResolvedValue({
      message: 'ok',
    });
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      protein: 150,
      carbs: 200,
      fat: 70,
      target_exercise_calories_burned: 400,
      target_exercise_duration_minutes: 45,
      protein_percentage: 30,
      carbs_percentage: 40,
      fat_percentage: 30,
      breakfast_percentage: 25,
      lunch_percentage: 35,
      dinner_percentage: 30,
      snacks_percentage: 10,
      custom_meal_percentages: { 'Post-workout': 5 },
    });
    await tools.sparky_manage_goals.execute!(
      { action: 'set_goals', start_date: '2026-06-15', calories: 2200 },
      opts
    );
    expect(goalService.manageGoalTimeline).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        p_calories: 2200,
        p_target_exercise_calories_burned: 400,
        p_target_exercise_duration_minutes: 45,
        p_protein_percentage: 30,
        p_carbs_percentage: 40,
        p_fat_percentage: 30,
        p_breakfast_percentage: 25,
        p_lunch_percentage: 35,
        p_dinner_percentage: 30,
        p_snacks_percentage: 10,
        custom_meal_percentages: { 'Post-workout': 5 },
      })
    );
  });

  // With all three macro percentages present, manageGoalTimeline recomputes the
  // gram values from them. An explicit gram value from the caller must win, so
  // the stored percentages are not carried over in that case.
  it('set_goals lets explicit macro grams win over stored macro percentages', async () => {
    vi.mocked(goalService.manageGoalTimeline).mockResolvedValue({
      message: 'ok',
    });
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      protein: 150,
      carbs: 200,
      fat: 70,
      protein_percentage: 30,
      carbs_percentage: 40,
      fat_percentage: 30,
      breakfast_percentage: 25,
    });
    await tools.sparky_manage_goals.execute!(
      { action: 'set_goals', start_date: '2026-06-15', protein: 180 },
      opts
    );
    const payload = vi
      .mocked(goalService.manageGoalTimeline)
      .mock.calls.at(-1)![1];
    expect(payload).toMatchObject({
      p_protein: 180,
      p_breakfast_percentage: 25,
    });
    expect(payload.p_protein_percentage).toBeUndefined();
    expect(payload.p_carbs_percentage).toBeUndefined();
    expect(payload.p_fat_percentage).toBeUndefined();
  });

  // #2115/#1958/#1925: caffeine_mg and alcohol_g were added as first-class
  // user_goals columns, but this tool never grew parameters for either, so
  // Sparky could not set a caffeine or alcohol goal on request.
  it('set_goals persists caffeine_mg and alcohol_g', async () => {
    vi.mocked(goalService.manageGoalTimeline).mockResolvedValue({
      message: 'ok',
    });
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      protein: 150,
      carbs: 250,
      fat: 67,
      water_goal_ml: 2000,
    });

    const result = await tools.sparky_manage_goals.execute!(
      {
        action: 'set_goals',
        start_date: '2026-06-15',
        caffeine_mg: 300,
        alcohol_g: 20,
      },
      opts
    );

    expect(result).toBe('✅ Goals set successfully starting from 2026-06-15.');
    expect(goalService.manageGoalTimeline).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ p_caffeine_mg: 300, p_alcohol_g: 20 })
    );
  });

  it('set_goals persists an added_sugars ceiling and keeps the stored one when omitted', async () => {
    vi.mocked(goalService.manageGoalTimeline).mockResolvedValue({
      message: 'ok',
    });
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      added_sugars: 25,
    });

    await tools.sparky_manage_goals.execute!(
      { action: 'set_goals', start_date: '2026-06-15', added_sugars: 30 },
      opts
    );
    await tools.sparky_manage_goals.execute!(
      { action: 'set_goals', start_date: '2026-06-16', calories: 1900 },
      opts
    );

    const calls = vi.mocked(goalService.manageGoalTimeline).mock.calls;
    expect(calls[0][1]).toMatchObject({ p_added_sugars: 30 });
    expect(calls[1][1]).toMatchObject({ p_added_sugars: 25 });
  });

  it('infers set_goals when action is omitted and only caffeine_mg or alcohol_g is sent', async () => {
    vi.mocked(goalService.manageGoalTimeline).mockResolvedValue({
      message: 'ok',
    });
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      protein: 150,
      carbs: 250,
      fat: 67,
      water_goal_ml: 2000,
    });

    const caffeineOnly = await tools.sparky_manage_goals.execute!(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { caffeine_mg: 300 } as any,
      opts
    );
    expect(caffeineOnly).toMatch(/^✅ Goals set successfully/);
    expect(goalService.manageGoalTimeline).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ p_caffeine_mg: 300 })
    );

    vi.mocked(goalService.manageGoalTimeline).mockClear();

    const alcoholOnly = await tools.sparky_manage_goals.execute!(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { alcohol_g: 20 } as any,
      opts
    );
    expect(alcoholOnly).toMatch(/^✅ Goals set successfully/);
    expect(goalService.manageGoalTimeline).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ p_alcohol_g: 20 })
    );
  });

  it('get_goals renders caffeine_mg and alcohol_g when set', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      protein: 150,
      carbs: 250,
      fat: 67,
      water_goal_ml: 2000,
      caffeine_mg: 300,
      alcohol_g: 20,
    });

    const result = await tools.sparky_manage_goals.execute!(
      { action: 'get_goals', target_date: '2026-06-01' },
      opts
    );

    expect(result).toContain('- **Caffeine:** 300 mg\n');
    expect(result).toContain('- **Alcohol:** 20 g\n');
  });

  it('get_goals says what breastfeeding added to the day', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2500,
      breastfeeding: {
        status: 'added',
        calculatedKcal: 500,
        addedKcal: 500,
        source: 'calculated',
        stage: 'months0to6',
      },
    });
    expect(
      await tools.sparky_manage_goals.execute!(
        { action: 'get_goals', target_date: '2026-06-01' },
        opts
      )
    ).toContain('- **Breastfeeding:** includes +500 kcal\n');
  });

  it('get_goals says how calorie cycling changed the day', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2161,
      calorie_cycling: {
        status: 'active',
        baseTarget: 2000,
        target: 2161,
        delta: 161,
        dayType: 'high',
        floor: 1500,
        clampedToFloor: false,
      },
    });
    const high = await tools.sparky_manage_goals.execute!(
      { action: 'get_goals', target_date: '2026-06-01' },
      opts
    );
    expect(high).toBe(
      '### Goals for 2026-06-01\n\n' +
        '- **Calories:** 2161 kcal\n' +
        '- **Calorie cycling:** high day (+161 kcal on a 2000 kcal base)\n'
    );

    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 1500,
      calorie_cycling: {
        status: 'active',
        baseTarget: 1800,
        target: 1500,
        delta: -300,
        dayType: 'low',
        floor: 1500,
        clampedToFloor: true,
      },
    });
    expect(
      await tools.sparky_manage_goals.execute!(
        { action: 'get_goals', target_date: '2026-06-01' },
        opts
      )
    ).toContain(
      '- **Calorie cycling:** low day (-300 kcal on a 1800 kcal base, held at the safety floor)\n'
    );

    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      calorie_cycling: {
        status: 'paused_weekly_plan',
        baseTarget: 2000,
        target: 2000,
        delta: 0,
        dayType: 'even',
        floor: 1500,
        clampedToFloor: false,
      },
    });
    expect(
      await tools.sparky_manage_goals.execute!(
        { action: 'get_goals', target_date: '2026-06-01' },
        opts
      )
    ).toContain(
      '- **Calorie cycling:** paused, because a weekly goal plan sets this day\n'
    );
  });

  it('set_goals without start_date defaults to today', async () => {
    vi.mocked(goalService.manageGoalTimeline).mockResolvedValue({
      message: 'ok',
    });
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      protein: 150,
      carbs: 250,
      fat: 67,
      water_goal_ml: 2000,
    });

    const result = await tools.sparky_manage_goals.execute!(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { action: 'set_goals', calories: 2200 } as any,
      opts
    );

    const today = todayInZone('UTC');
    expect(result).toBe(`✅ Goals set successfully starting from ${today}.`);
    expect(goalService.manageGoalTimeline).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ p_start_date: today, p_calories: 2200 })
    );
  });

  it('rejects unknown actions', async () => {
    const result = await tools.sparky_manage_goals.execute!(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { action: 'bogus_action' } as any,
      opts
    );

    expect(result).toMatch(/^Error \[VALIDATION\]: action:/);
  });

  it('rejects stray keys (strict per-action schema)', async () => {
    const result = await tools.sparky_manage_goals.execute!(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { action: 'get_goals', foo: 1 } as any,
      opts
    );

    expect(result).toBe('Error [VALIDATION]: Unrecognized key: "foo"');
  });

  it('list_goal_timeline renders one line per goal change', async () => {
    vi.mocked(goalRepository.getGoalTimeline).mockResolvedValue([
      {
        id: 'goal-1',
        goal_date: '2026-06-01',
        calories: 2000,
        protein: 150,
        carbs: 250,
        fat: 67,
        water_goal_ml: 2000,
      },
      {
        id: 'goal-2',
        goal_date: '2026-05-01',
        calories: 1800,
        protein: 140,
        carbs: 200,
        fat: 60,
        water_goal_ml: 1500,
      },
    ]);

    const result = await tools.sparky_manage_goals.execute!(
      { action: 'list_goal_timeline' },
      opts
    );

    expect(result).toBe(
      '# Goal Timeline\n\n' +
        '**2026-06-01**: 2000 kcal | P: 150g | C: 250g | F: 67g | W: 2000ml\n\n' +
        '**2026-05-01**: 1800 kcal | P: 140g | C: 200g | F: 60g | W: 1500ml'
    );
    expect(goalRepository.getGoalTimeline).toHaveBeenCalledWith('user-1');
  });

  it('list_goal_timeline renders a pg local-midnight Date goal_date as a calendar-day string', async () => {
    vi.mocked(goalRepository.getGoalTimeline).mockResolvedValue([
      {
        id: 'goal-1',
        goal_date: new Date(2026, 5, 1),
        calories: 2000,
        protein: 150,
        carbs: 250,
        fat: 67,
        water_goal_ml: 2000,
      },
    ]);

    const result = await tools.sparky_manage_goals.execute!(
      { action: 'list_goal_timeline' },
      opts
    );

    expect(result).toBe(
      '# Goal Timeline\n\n' +
        '**2026-06-01**: 2000 kcal | P: 150g | C: 250g | F: 67g | W: 2000ml'
    );
  });

  it('list_goal_timeline puts the default row last, rounds values and skips empty ones', async () => {
    // Postgres sorts the undated default row first with ORDER BY goal_date DESC.
    vi.mocked(goalRepository.getGoalTimeline).mockResolvedValue([
      {
        id: 'goal-3',
        goal_date: null,
        calories: 2000,
        protein: 150,
        carbs: 250,
        fat: 67,
        water_goal_ml: null,
      },
      {
        id: 'goal-1',
        goal_date: '2026-06-01',
        calories: 2000,
        protein: 150.33333333333334,
        carbs: 250,
        fat: 101.1111111111111,
        water_goal_ml: 2000,
      },
    ]);
    const result = await tools.sparky_manage_goals.execute!(
      { action: 'list_goal_timeline' },
      opts
    );
    expect(result).toBe(
      '# Goal Timeline\n\n' +
        '**2026-06-01**: 2000 kcal | P: 150.3g | C: 250g | F: 101.1g | W: 2000ml\n\n' +
        '**Default (no start date)**: 2000 kcal | P: 150g | C: 250g | F: 67g'
    );
    expect(result).not.toContain('null');
  });

  it('list_goal_timeline keeps dated rows newest first wherever the default row is', async () => {
    vi.mocked(goalRepository.getGoalTimeline).mockResolvedValue([
      {
        id: 'goal-1',
        goal_date: '2026-06-01',
        calories: 2000,
        protein: null,
        carbs: null,
        fat: null,
        water_goal_ml: null,
      },
      {
        id: 'goal-3',
        goal_date: null,
        calories: 1800,
        protein: null,
        carbs: null,
        fat: null,
        water_goal_ml: null,
      },
      {
        id: 'goal-2',
        goal_date: '2026-05-01',
        calories: null,
        protein: null,
        carbs: null,
        fat: null,
        water_goal_ml: null,
      },
    ]);
    const result = await tools.sparky_manage_goals.execute!(
      { action: 'list_goal_timeline' },
      opts
    );
    expect(result).toBe(
      '# Goal Timeline\n\n' +
        '**2026-06-01**: 2000 kcal\n\n' +
        '**2026-05-01**: no values\n\n' +
        '**Default (no start date)**: 1800 kcal'
    );
  });

  it('list_goal_timeline reports when there are no goals', async () => {
    vi.mocked(goalRepository.getGoalTimeline).mockResolvedValue([]);

    const result = await tools.sparky_manage_goals.execute!(
      { action: 'list_goal_timeline' },
      opts
    );

    expect(result).toBe('# Goal Timeline\n\nNo results found.');
  });

  it('returns DB_ERROR when the service throws', async () => {
    vi.mocked(goalService.getUserGoals).mockRejectedValue(new Error('boom'));

    const result = await tools.sparky_manage_goals.execute!(
      { action: 'get_goals' },
      opts
    );

    expect(result).toBe(DB_ERROR_TEXT);
  });
});

describe('sparky_get_goal_snapshot', () => {
  it("projects the server's goal object down to MCP's column set", async () => {
    const snapshotFields = {
      calories: 2000,
      protein: 150,
      carbs: 250,
      fat: 67,
      water_goal_ml: 1920,
      saturated_fat: 20,
      polyunsaturated_fat: 10,
      monounsaturated_fat: 25,
      trans_fat: 0,
      cholesterol: 300,
      sodium: 2300,
      potassium: 3500,
      dietary_fiber: 25,
      sugars: 50,
      vitamin_a: 900,
      vitamin_c: 90,
      calcium: 1000,
      iron: 18,
    };
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      ...snapshotFields,
      protein_percentage: null,
      breakfast_percentage: 25,
      custom_nutrients: {},
    });

    const result = await tools.sparky_get_goal_snapshot.execute!(
      { target_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      JSON.stringify({ ...snapshotFields, goal_directions: {} })
    );
    expect(goalService.getUserGoals).toHaveBeenCalledWith(
      'user-1',
      '2026-06-01',
      undefined,
      true
    );
  });

  it('includes the day of calorie cycling when switched on', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2161,
      calorie_cycling: {
        status: 'active',
        baseTarget: 2000,
        target: 2161,
        delta: 161,
        dayType: 'high',
        floor: 1500,
        clampedToFloor: false,
      },
    });

    const result = await tools.sparky_get_goal_snapshot.execute!({}, opts);

    expect(result).toBe(
      JSON.stringify({
        calories: 2161,
        calorie_cycling: {
          status: 'active',
          day_type: 'high',
          base_calories: 2000,
          change_kcal: 161,
          held_at_safety_floor: false,
        },
        goal_directions: {},
      })
    );
  });

  it('defaults to today (UTC) when no target_date is given', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({ calories: 2000 });

    const result = await tools.sparky_get_goal_snapshot.execute!({}, opts);

    expect(result).toBe(
      JSON.stringify({ calories: 2000, goal_directions: {} })
    );
    expect(goalService.getUserGoals).toHaveBeenCalledWith(
      'user-1',
      todayInZone('UTC'),
      undefined,
      true
    );
  });

  // #2115/#1958/#1925: this tool projects the server's goal object down to
  // its own hand-enumerated column set (GOAL_SNAPSHOT_FIELDS), separate from
  // sparky_manage_goals' get_goals action, so it needed the same caffeine_mg
  // and alcohol_g addition independently.
  it('includes caffeine_mg and alcohol_g when set', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      caffeine_mg: 300,
      alcohol_g: 20,
    });

    const result = await tools.sparky_get_goal_snapshot.execute!({}, opts);

    expect(result).toBe(
      JSON.stringify({
        calories: 2000,
        caffeine_mg: 300,
        alcohol_g: 20,
        goal_directions: {},
      })
    );
  });

  it('includes custom goal_directions from nutrientGoalPreferenceService', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({ calories: 2000 });
    vi.mocked(
      nutrientGoalPreferenceService.getEffectiveGoalTypes
    ).mockResolvedValue({
      calories: { goalType: 'target', targetMin: 1800, targetMax: 2200 },
    });

    const result = await tools.sparky_get_goal_snapshot.execute!({}, opts);

    expect(result).toBe(
      JSON.stringify({
        calories: 2000,
        goal_directions: {
          calories: { goalType: 'target', targetMin: 1800, targetMax: 2200 },
        },
      })
    );
  });

  it('marks default directions in goal_directions', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({ calories: 2000 });
    const directions = {
      calories: { goalType: 'minimum', isDefault: true },
      protein: { goalType: 'minimum' },
    } as const;
    vi.mocked(
      nutrientGoalPreferenceService.getEffectiveGoalTypes
    ).mockResolvedValue(directions);

    const result = await tools.sparky_get_goal_snapshot.execute!({}, opts);

    expect(JSON.parse(result as string).goal_directions).toEqual(directions);
    expect(
      nutrientGoalPreferenceService.getEffectiveGoalTypes
    ).toHaveBeenCalledWith(expect.any(String), { markDefaults: true });
  });

  it("maps 'not found' service errors to NOT_FOUND", async () => {
    vi.mocked(goalService.getUserGoals).mockRejectedValue(
      new Error('Goal not found')
    );

    const result = await tools.sparky_get_goal_snapshot.execute!(
      { target_date: '2026-06-01' },
      opts
    );

    expect(result).toBe(
      "Error [NOT_FOUND]: Goal with ID '2026-06-01' not found.\n\nSuggestion: Check the ID and try again."
    );
  });

  it('rejects malformed dates', async () => {
    const result = await tools.sparky_get_goal_snapshot.execute!(
      { target_date: '06/01/2026' },
      opts
    );

    expect(result).toBe(
      'Error [VALIDATION]: target_date: Date must be in YYYY-MM-DD format (or "today", "yesterday", "tomorrow")'
    );
  });

  it('returns DB_ERROR for other service failures', async () => {
    vi.mocked(goalService.getUserGoals).mockRejectedValue(new Error('boom'));

    const result = await tools.sparky_get_goal_snapshot.execute!({}, opts);

    expect(result).toBe(DB_ERROR_TEXT);
  });

  describe('set_goals weight (target body weight)', () => {
    it('stores a weight-only call as the target weight without a timeline entry', async () => {
      const result = await tools.sparky_manage_goals.execute!(
        { action: 'set_goals', weight: 72.5 },
        opts
      );
      expect(result).toBe('✅ Target weight set to 72.5 kg.');
      expect(onboardingService.setTargetWeight).toHaveBeenCalledWith(
        'user-1',
        72.5
      );
      expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
    });

    it('infers set_goals from weight alone', async () => {
      const result = await tools.sparky_manage_goals.execute!(
        { weight: 80 },
        opts
      );
      expect(result).toBe('✅ Target weight set to 80 kg.');
      expect(onboardingService.setTargetWeight).toHaveBeenCalledWith(
        'user-1',
        80
      );
    });

    it("converts from the user's lbs preference and rounds to the column", async () => {
      vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
        default_weight_unit: 'lbs',
      } as never);
      const result = await tools.sparky_manage_goals.execute!(
        { action: 'set_goals', weight: 165 },
        opts
      );
      expect(result).toBe('✅ Target weight set to 165 lbs (74.84 kg).');
      expect(onboardingService.setTargetWeight).toHaveBeenCalledWith(
        'user-1',
        74.84
      );
    });

    it('an explicit weight_unit wins over the preference', async () => {
      vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
        default_weight_unit: 'lbs',
      } as never);
      await tools.sparky_manage_goals.execute!(
        { action: 'set_goals', weight: 70, weight_unit: 'kg' },
        opts
      );
      expect(onboardingService.setTargetWeight).toHaveBeenCalledWith(
        'user-1',
        70
      );
      expect(preferenceService.getUserPreferences).not.toHaveBeenCalled();
    });

    it('stores weight and the other goals together', async () => {
      vi.mocked(goalService.getUserGoals).mockResolvedValue({
        calories: 2000,
      });
      vi.mocked(goalService.manageGoalTimeline).mockResolvedValue({
        message: 'ok',
      });
      const result = await tools.sparky_manage_goals.execute!(
        {
          action: 'set_goals',
          start_date: '2026-06-15',
          calories: 2200,
          weight: 75,
        },
        opts
      );
      expect(result).toBe(
        '✅ Goals set successfully starting from 2026-06-15. Target weight set to 75 kg.'
      );
      expect(onboardingService.setTargetWeight).toHaveBeenCalledWith(
        'user-1',
        75
      );
      expect(goalService.manageGoalTimeline).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ p_calories: 2200 })
      );
      expect(
        vi.mocked(goalService.manageGoalTimeline).mock.calls[0][1]
      ).not.toHaveProperty('p_weight');
    });

    it.each([0, 0.004, 1000])('refuses weight %s', async (weight) => {
      const result = await tools.sparky_manage_goals.execute!(
        { action: 'set_goals', weight, weight_unit: 'kg', calories: 2000 },
        opts
      );
      expect(result).toMatch(/VALIDATION.*999\.99 kg/s);
      expect(onboardingService.setTargetWeight).not.toHaveBeenCalled();
      expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
    });

    it('leaves the target weight alone when the goal timeline write fails', async () => {
      vi.mocked(goalService.getUserGoals).mockResolvedValue({ calories: 2000 });
      vi.mocked(goalService.manageGoalTimeline).mockRejectedValue(
        new Error('db down')
      );
      const result = await tools.sparky_manage_goals.execute!(
        { action: 'set_goals', calories: 2200, weight: 75 },
        opts
      );
      expect(result).toBe(DB_ERROR_TEXT);
      expect(onboardingService.setTargetWeight).not.toHaveBeenCalled();
    });

    describe('when only the target weight write fails', () => {
      const setGoalsAndWeight = async (cause: unknown) => {
        vi.mocked(goalService.getUserGoals).mockResolvedValue({
          calories: 2000,
        });
        vi.mocked(goalService.manageGoalTimeline).mockResolvedValue({
          message: 'ok',
        });
        // The service wraps the pg error, as onboardingService does.
        vi.mocked(onboardingService.setTargetWeight).mockRejectedValueOnce(
          new Error('Failed to save target weight.', { cause })
        );
        return tools.sparky_manage_goals.execute!(
          {
            action: 'set_goals',
            start_date: '2026-06-15',
            calories: 2200,
            weight: 165,
            weight_unit: 'lbs',
          },
          opts
        );
      };
      const tail =
        '\n\nDo not repeat this call, the goals are already saved. Tell the user the target weight was not changed.';

      it('reports a partial success, not an error', async () => {
        const result = await setGoalsAndWeight(new Error('db down'));
        expect(goalService.manageGoalTimeline).toHaveBeenCalled();
        expect(onboardingService.setTargetWeight).toHaveBeenCalledWith(
          'user-1',
          74.84
        );
        expect(result).toBe(
          '⚠️ Partial success: goals set successfully starting from 2026-06-15, but the target weight of 165 lbs (74.84 kg) was NOT saved: a database error occurred.' +
            tail
        );
        expect(isToolErrorText(result as string)).toBe(false);
      });

      it('names a rejected constraint', async () => {
        const result = await setGoalsAndWeight(
          Object.assign(new Error('x'), {
            code: '23514',
            constraint: 'target_weight_check',
          })
        );
        expect(result).toContain(
          'NOT saved: the database rejected it (check constraint target_weight_check).'
        );
      });

      it('says when the account may not change it', async () => {
        const result = await setGoalsAndWeight(
          Object.assign(new Error('x'), { code: '42501' })
        );
        expect(result).toContain('NOT saved: this account may not change it.');
      });
    });

    it('treats empty extras as a weight-only call', async () => {
      const result = await tools.sparky_manage_goals.execute!(
        { action: 'set_goals', weight: 70, custom_nutrients: {} },
        opts
      );
      expect(result).toBe('✅ Target weight set to 70 kg.');
      expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
    });

    it('says start_date does not apply to a weight-only call', async () => {
      const result = await tools.sparky_manage_goals.execute!(
        { action: 'set_goals', start_date: '2026-07-01', weight: 70 },
        opts
      );
      expect(result).toBe(
        '✅ Target weight set to 70 kg. The target weight has no start date, so start_date was not used.'
      );
      expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
    });

    it('asks for weight_unit when the preference is not kg or lbs', async () => {
      vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
        default_weight_unit: 'st',
      } as never);
      const result = await tools.sparky_manage_goals.execute!(
        { action: 'set_goals', weight: 11 },
        opts
      );
      expect(result).toMatch(/VALIDATION.*weight_unit/s);
      expect(onboardingService.setTargetWeight).not.toHaveBeenCalled();
    });

    it.each([{}, { default_weight_unit: null }, { default_weight_unit: '' }])(
      'asks for weight_unit when no weight unit preference is stored (%j)',
      async (prefs) => {
        // getUserPreferences returns defaults without a weight unit when the row
        // is missing or the read fails; that must not be read as kg.
        vi.mocked(preferenceService.getUserPreferences).mockResolvedValue(
          prefs as never
        );
        const result = await tools.sparky_manage_goals.execute!(
          { action: 'set_goals', weight: 165 },
          opts
        );
        expect(result).toMatch(/VALIDATION.*weight_unit/s);
        expect(onboardingService.setTargetWeight).not.toHaveBeenCalled();
      }
    );

    it('treats null and empty numeric extras as not given', async () => {
      const result = await tools.sparky_manage_goals.execute!(
        {
          action: 'set_goals',
          weight: 70,
          calories: null,
          protein: '',
        } as never,
        opts
      );
      expect(result).toBe('✅ Target weight set to 70 kg.');
      expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
    });

    it('ignores a null weight and keeps the other goals', async () => {
      vi.mocked(goalService.getUserGoals).mockResolvedValue({ calories: 1800 });
      vi.mocked(goalService.manageGoalTimeline).mockResolvedValue({
        message: 'ok',
      });
      await tools.sparky_manage_goals.execute!(
        {
          action: 'set_goals',
          weight: null,
          weight_unit: null,
          calories: 2000,
        } as never,
        opts
      );
      expect(onboardingService.setTargetWeight).not.toHaveBeenCalled();
      expect(goalService.manageGoalTimeline).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ p_calories: 2000 })
      );
    });

    it('keeps an explicit 0 on the execute path', async () => {
      vi.mocked(goalService.getUserGoals).mockResolvedValue({
        caffeine_mg: 400,
      });
      vi.mocked(goalService.manageGoalTimeline).mockResolvedValue({
        message: 'ok',
      });
      await tools.sparky_manage_goals.execute!(
        { action: 'set_goals', caffeine_mg: 0 },
        opts
      );
      expect(goalService.manageGoalTimeline).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ p_caffeine_mg: 0 })
      );
    });

    it('drops blank custom nutrient values instead of storing 0', async () => {
      vi.mocked(goalService.getUserGoals).mockResolvedValue({});
      vi.mocked(goalService.manageGoalTimeline).mockResolvedValue({
        message: 'ok',
      });
      await tools.sparky_manage_goals.execute!(
        {
          action: 'set_goals',
          calories: 2000,
          custom_nutrients: { Omega3: null, Zinc: '', Iodine: 150 },
        } as never,
        opts
      );
      expect(goalService.manageGoalTimeline).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ custom_nutrients: { Iodine: 150 } })
      );
    });

    it('every numeric set_goals field treats null, blank and whitespace as not given', () => {
      const shape = manageGoalsInput.shape as Record<string, unknown>;
      const numericKeys = Object.keys(shape).filter(
        (k) =>
          (
            manageGoalsInput.safeParse({ action: 'set_goals', [k]: '5' })
              .data as Record<string, unknown> | undefined
          )?.[k] === 5
      );
      expect(numericKeys).toEqual(
        expect.arrayContaining(['calories', 'weight', 'caffeine_mg', 'iron'])
      );
      for (const k of numericKeys) {
        for (const blank of [null, '', ' ']) {
          for (const schema of [manageGoalsInput, manageGoalsSchema]) {
            const parsed = schema.safeParse({
              action: 'set_goals',
              [k]: blank,
            });
            expect(parsed.success, `${k}=${JSON.stringify(blank)}`).toBe(true);
            expect(
              (parsed.data as Record<string, unknown>)[k],
              `${k}=${JSON.stringify(blank)}`
            ).toBeUndefined();
          }
        }
      }
    });

    it.each([true, [], 'abc', -1])('refuses %j as a goal number', (v) => {
      expect(
        manageGoalsSchema.safeParse({ action: 'set_goals', calories: v })
          .success
      ).toBe(false);
    });

    it('the published schema drops null and empty numbers but keeps an explicit 0', () => {
      const parsed = manageGoalsInput.parse({
        action: 'set_goals',
        calories: null,
        protein: '',
        fat: 0,
      });
      expect(parsed.calories).toBeUndefined();
      expect(parsed.protein).toBeUndefined();
      expect(parsed.fat).toBe(0);
    });

    it("refuses in a family member's account", async () => {
      vi.mocked(actorUserIdFor).mockReturnValue('someone-else');
      const result = await tools.sparky_manage_goals.execute!(
        { action: 'set_goals', weight: 70 },
        opts
      );
      expect(result).toMatch(/own account/);
      expect(onboardingService.setTargetWeight).not.toHaveBeenCalled();
    });

    it("refuses the whole call in a family member's account, goals included", async () => {
      vi.mocked(actorUserIdFor).mockReturnValue('someone-else');
      const result = await tools.sparky_manage_goals.execute!(
        { action: 'set_goals', weight: 70, calories: 2000 },
        opts
      );
      expect(result).toMatch(/own account/);
      expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
      expect(onboardingService.setTargetWeight).not.toHaveBeenCalled();
    });
  });
});

describe('goal directions', () => {
  const GOALS = {
    calories: 1950,
    protein: 150,
    carbs: 200,
    fat: 60,
    water_goal_ml: 2000,
    sodium: 2300,
    caffeine_mg: null,
    alcohol_g: null,
    custom_nutrients: { Magnesium: 400 },
  };

  it('get_goals prints the direction next to each value and marks defaults', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue(GOALS);
    vi.mocked(
      nutrientGoalPreferenceService.getEffectiveGoalTypes
    ).mockResolvedValue({
      calories: { goalType: 'maximum' },
      protein: { goalType: 'minimum', isDefault: true },
      carbs: { goalType: 'target', targetMin: 180, targetMax: 220 },
      fat: { goalType: 'minimum', isDefault: true },
      sodium: { goalType: 'maximum', isDefault: true },
      Magnesium: { goalType: 'minimum' },
    });

    const result = await tools.sparky_manage_goals.execute!(
      { action: 'get_goals', target_date: '2026-06-01' },
      opts
    );

    expect(
      nutrientGoalPreferenceService.getEffectiveGoalTypes
    ).toHaveBeenCalledWith('user-1', { markDefaults: true });
    expect(result).toContain('- **Calories:** 1950 kcal (maximum)\n');
    expect(result).toContain('- **Protein:** 150g (minimum, default)\n');
    expect(result).toContain('- **Carbs:** 200g (target 180–220)\n');
    expect(result).toContain('- **Sodium:** 2300 mg (maximum, default)\n');
    expect(result).toContain('- **Magnesium:** 400 (minimum)\n');
    // Water has no direction.
    expect(result).toContain('- **Water:** 2000ml\n');
  });

  it('get_goals prints an unset caffeine or alcohol goal as not set', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue(GOALS);

    const result = await tools.sparky_manage_goals.execute!(
      { action: 'get_goals', target_date: '2026-06-01' },
      opts
    );

    expect(result).toContain('- **Caffeine:** not set\n');
    expect(result).toContain('- **Alcohol:** not set\n');
  });

  it('get_goals still lists the goals when the directions fail to load', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue(GOALS);
    vi.mocked(
      nutrientGoalPreferenceService.getEffectiveGoalTypes
    ).mockRejectedValue(new Error('boom'));

    const result = await tools.sparky_manage_goals.execute!(
      { action: 'get_goals', target_date: '2026-06-01' },
      opts
    );

    expect(result).toContain('- **Calories:** 1950 kcal\n');
    expect(result).not.toMatch(/Error/);
    expect(result).toMatch(/directions could not be loaded/);
  });

  it('set_goals saves directions alone without a goal timeline entry', async () => {
    const result = await tools.sparky_manage_goals.execute!(
      {
        action: 'set_goals',
        goal_directions: {
          calories: 'maximum',
          protein: 'minimum',
          sodium: 'default',
          carbs: { direction: 'target', min: 180, max: 220 },
        },
      },
      opts
    );

    expect(
      nutrientGoalPreferenceService.setGoalPreferences
    ).toHaveBeenCalledWith('user-1', [
      { nutrientKey: 'calories', goalType: 'maximum' },
      { nutrientKey: 'protein', goalType: 'minimum' },
      { nutrientKey: 'sodium', goalType: 'default' },
      {
        nutrientKey: 'carbs',
        goalType: 'target',
        targetMin: 180,
        targetMax: 220,
      },
    ]);
    expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
    expect(goalService.getUserGoals).not.toHaveBeenCalled();
    expect(isToolErrorText(result as string)).toBe(false);
    expect(result).toMatch(/calories: maximum/);
    expect(result).toMatch(/sodium: default/);
  });

  it('infers set_goals from goal_directions alone', async () => {
    await tools.sparky_manage_goals.execute!(
      { goal_directions: { calories: 'maximum' } },
      opts
    );

    expect(
      nutrientGoalPreferenceService.setGoalPreferences
    ).toHaveBeenCalledWith('user-1', [
      { nutrientKey: 'calories', goalType: 'maximum' },
    ]);
  });

  it('says start_date does not apply to directions alone', async () => {
    const result = await tools.sparky_manage_goals.execute!(
      {
        action: 'set_goals',
        start_date: '2026-06-01',
        goal_directions: { calories: 'maximum' },
      },
      opts
    );

    expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
    expect(result).toMatch(/start_date was not used/);
  });

  it('set_goals checks directions first and saves them after the goal values', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue(GOALS);
    const order: string[] = [];
    vi.mocked(
      nutrientGoalPreferenceService.validateGoalPreferenceChanges
    ).mockImplementation(async () => {
      order.push('check');
    });
    vi.mocked(
      nutrientGoalPreferenceService.setGoalPreferences
    ).mockImplementation(async () => {
      order.push('directions');
    });
    vi.mocked(goalService.manageGoalTimeline).mockImplementation(async () => {
      order.push('timeline');
      return {} as never;
    });

    const result = await tools.sparky_manage_goals.execute!(
      {
        action: 'set_goals',
        start_date: '2026-06-01',
        calories: 1900,
        goal_directions: { calories: 'maximum' },
      },
      opts
    );

    expect(order).toEqual(['check', 'timeline', 'directions']);
    expect(goalService.manageGoalTimeline).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ p_calories: 1900 })
    );
    // Directions are not a goal column.
    expect(
      vi.mocked(goalService.manageGoalTimeline).mock.calls[0][1]
    ).not.toHaveProperty('goal_directions');
    expect(isToolErrorText(result as string)).toBe(false);
  });

  it('leaves the directions as they were when the goal timeline write fails', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue(GOALS);
    vi.mocked(goalService.manageGoalTimeline).mockRejectedValue(
      new Error('db down')
    );

    const result = await tools.sparky_manage_goals.execute!(
      {
        action: 'set_goals',
        start_date: '2026-06-01',
        calories: 1900,
        weight: 80,
        weight_unit: 'kg',
        goal_directions: { calories: 'maximum' },
      },
      opts
    );

    // As before directions existed: the call fails and nothing new applies,
    // so a new maximum never meets the old calorie value.
    expect(result).toBe(DB_ERROR_TEXT);
    expect(
      nutrientGoalPreferenceService.setGoalPreferences
    ).not.toHaveBeenCalled();
    expect(onboardingService.setTargetWeight).not.toHaveBeenCalled();
  });

  it('leaves the directions as they were when reading the goals fails', async () => {
    vi.mocked(goalService.getUserGoals).mockRejectedValue(new Error('db down'));
    const result = await tools.sparky_manage_goals.execute!(
      {
        action: 'set_goals',
        calories: 1900,
        goal_directions: { calories: 'maximum' },
      },
      opts
    );
    expect(result).toBe(DB_ERROR_TEXT);
    expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
    expect(
      nutrientGoalPreferenceService.setGoalPreferences
    ).not.toHaveBeenCalled();
  });

  it('says the goals are saved when only the directions then fail', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue(GOALS);
    vi.mocked(
      nutrientGoalPreferenceService.setGoalPreferences
    ).mockRejectedValue(new Error('db down'));
    const result = (await tools.sparky_manage_goals.execute!(
      {
        action: 'set_goals',
        start_date: '2026-06-01',
        calories: 1900,
        goal_directions: { calories: 'maximum' },
      },
      opts
    )) as string;
    expect(isToolErrorText(result)).toBe(false);
    expect(result).toContain(
      'goals set successfully starting from 2026-06-01, but the goal directions (calories: maximum) were NOT saved'
    );
    expect(result).toMatch(/Do not repeat this call/);
    expect(result).toMatch(
      /A call with only goal_directions saves the directions without touching the goal timeline/
    );
  });

  it('says the target weight was not saved either when the directions fail', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue(GOALS);
    vi.mocked(
      nutrientGoalPreferenceService.setGoalPreferences
    ).mockRejectedValue(new Error('db down'));
    const result = (await tools.sparky_manage_goals.execute!(
      {
        action: 'set_goals',
        calories: 1900,
        weight: 80,
        weight_unit: 'kg',
        goal_directions: { calories: 'maximum' },
      },
      opts
    )) as string;
    expect(result).toMatch(/target weight of 80 kg was not saved either/);
    expect(result).toMatch(/only goal_directions and weight saves them/);
    expect(onboardingService.setTargetWeight).not.toHaveBeenCalled();
  });

  it('refuses an unknown nutrient key before writing anything', async () => {
    vi.mocked(
      nutrientGoalPreferenceService.validateGoalPreferenceChanges
    ).mockRejectedValue(
      Object.assign(new Error('Unknown nutrient key: water_goal_ml'), {
        name: 'GoalPreferenceValidationError',
      })
    );

    const result = await tools.sparky_manage_goals.execute!(
      {
        action: 'set_goals',
        calories: 1900,
        goal_directions: { water_goal_ml: 'maximum' },
      },
      opts
    );

    expect(isToolErrorText(result as string)).toBe(true);
    expect(result).toMatch(/water_goal_ml/);
    expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
  });

  it('rejects a direction it does not know and a target without its band', () => {
    expect(
      manageGoalsSchema.safeParse({
        action: 'set_goals',
        goal_directions: { calories: 'floor' },
      }).success
    ).toBe(false);
    expect(
      manageGoalsSchema.safeParse({
        action: 'set_goals',
        goal_directions: { calories: 'target' },
      }).success
    ).toBe(false);
    for (const blank of [null, '', ' ', true]) {
      expect(
        manageGoalsSchema.safeParse({
          action: 'set_goals',
          goal_directions: {
            calories: { direction: 'target', min: blank, max: blank },
          },
        }).success
      ).toBe(false);
    }
    expect(
      manageGoalsSchema.safeParse({
        action: 'set_goals',
        goal_directions: {
          calories: { direction: 'target', min: 2200, max: 1800 },
        },
      }).success
    ).toBe(false);
    expect(
      manageGoalsInput.safeParse({
        action: 'set_goals',
        goal_directions: { calories: 'maximum' },
      }).success
    ).toBe(true);
  });

  it('treats an empty goal_directions as not given', async () => {
    await tools.sparky_manage_goals.execute!(
      { action: 'set_goals', weight: 80, goal_directions: {} },
      opts
    );

    expect(
      nutrientGoalPreferenceService.setGoalPreferences
    ).not.toHaveBeenCalled();
    expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
    expect(onboardingService.setTargetWeight).toHaveBeenCalledWith(
      'user-1',
      80
    );
  });

  it('saves directions and the target weight without a timeline entry', async () => {
    const result = await tools.sparky_manage_goals.execute!(
      {
        action: 'set_goals',
        weight: 80,
        goal_directions: { calories: 'maximum' },
      },
      opts
    );

    expect(nutrientGoalPreferenceService.setGoalPreferences).toHaveBeenCalled();
    expect(onboardingService.setTargetWeight).toHaveBeenCalledWith(
      'user-1',
      80
    );
    expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
    expect(result).toMatch(/Target weight set to 80 kg/);
  });

  it("writes no directions when a weight in a family member's account refuses the call", async () => {
    vi.mocked(actorUserIdFor).mockReturnValue('someone-else');
    const result = await tools.sparky_manage_goals.execute!(
      {
        action: 'set_goals',
        weight: 70,
        goal_directions: { calories: 'maximum' },
      },
      opts
    );
    expect(result).toMatch(/own account/);
    expect(
      nutrientGoalPreferenceService.setGoalPreferences
    ).not.toHaveBeenCalled();
  });

  it('says the directions were saved when the target weight then fails', async () => {
    vi.mocked(onboardingService.setTargetWeight).mockRejectedValueOnce(
      new Error('db down')
    );
    const result = await tools.sparky_manage_goals.execute!(
      {
        action: 'set_goals',
        weight: 80,
        goal_directions: { calories: 'maximum' },
      },
      opts
    );
    expect(result).toMatch(
      /Partial success: Goal directions set \(calories: maximum\)/
    );
    expect(result).toMatch(/target weight of 80 kg was NOT saved/);
    // A replay would write the directions again; only the weight is retried.
    expect(result).not.toMatch(/Repeating the same call is safe/);
    expect(result).toMatch(/call set_goals with only weight and weight_unit/);
    expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
  });

  it('refuses a custom nutrient the user does not have before writing anything', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue(GOALS);
    const result = await tools.sparky_manage_goals.execute!(
      {
        custom_nutrients: { Magnesuim: 100 },
        goal_directions: { calories: 'maximum' },
      },
      opts
    );
    expect(isToolErrorText(result as string)).toBe(true);
    expect(result).toMatch(/Magnesuim is not a custom nutrient/);
    expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
    expect(
      nutrientGoalPreferenceService.setGoalPreferences
    ).not.toHaveBeenCalled();
  });

  it("never shows a custom nutrient's direction on the built-in water goal", async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      water_goal_ml: 2500,
    });
    vi.mocked(
      nutrientGoalPreferenceService.getEffectiveGoalTypes
    ).mockResolvedValue({
      water_goal_ml: { goalType: 'maximum' },
    });
    const result = await tools.sparky_manage_goals.execute!(
      { action: 'get_goals', target_date: '2026-06-01' },
      opts
    );
    expect(result).toContain('- **Water:** 2500ml\n');
    expect(result).toContain('- **water_goal_ml:** not set (maximum)\n');
  });

  it('writes nothing for an empty goal_directions with no other fields', async () => {
    for (const args of [
      { goal_directions: {} },
      { action: 'set_goals' as const, goal_directions: {} },
      {
        action: 'set_goals' as const,
        start_date: '2026-06-01',
        goal_directions: {},
      },
    ]) {
      const result = await tools.sparky_manage_goals.execute!(args, opts);
      expect(isToolErrorText(result as string)).toBe(true);
      expect(result).toMatch(/nothing to set/);
    }
    expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
    expect(
      nutrientGoalPreferenceService.setGoalPreferences
    ).not.toHaveBeenCalled();
  });

  it('get_goals shows a saved target range even when the goal value is unset', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      protein: null,
      sodium: 0,
      caffeine_mg: null,
      custom_nutrients: { Magnesium: null },
    });
    vi.mocked(
      nutrientGoalPreferenceService.getEffectiveGoalTypes
    ).mockResolvedValue({
      protein: { goalType: 'target', targetMin: 120, targetMax: 160 },
      sodium: { goalType: 'target', targetMin: 1500, targetMax: 2300 },
      caffeine_mg: { goalType: 'target', targetMin: 0, targetMax: 300 },
      Magnesium: { goalType: 'target', targetMin: 300, targetMax: 400 },
      iron: { goalType: 'maximum' },
    });

    const result = await tools.sparky_manage_goals.execute!(
      { action: 'get_goals', target_date: '2026-06-01' },
      opts
    );

    expect(result).toContain('- **Protein:** not set (target 120–160)\n');
    expect(result).toContain('- **Sodium:** not set (target 1500–2300)\n');
    expect(result).toContain('- **Caffeine:** not set (target 0–300)\n');
    expect(result).toContain('- **Magnesium:** not set (target 300–400)\n');
    // A chosen direction is shown even without a value.
    expect(result).toContain('- **Iron:** not set (maximum)\n');
  });

  it('get_goals shows a custom nutrient range that has no goal value at all', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      calories: 2000,
      custom_nutrients: { Zinc: 11 },
    });
    vi.mocked(
      nutrientGoalPreferenceService.getEffectiveGoalTypes
    ).mockResolvedValue({
      calories: { goalType: 'minimum', isDefault: true },
      Zinc: { goalType: 'minimum', isDefault: true },
      Magnesium: { goalType: 'target', targetMin: 300, targetMax: 400 },
      Omega3: { goalType: 'maximum' },
      Selenium: { goalType: 'minimum', isDefault: true },
    });

    const result = await tools.sparky_manage_goals.execute!(
      { action: 'get_goals', target_date: '2026-06-01' },
      opts
    );

    expect(result).toContain('- **Zinc:** 11 (minimum, default)\n');
    expect(result).toContain('- **Magnesium:** not set (target 300–400)\n');
    // A chosen direction shows even without a value; a default does not.
    expect(result).toContain('- **Omega3:** not set (maximum)\n');
    expect(result).not.toMatch(/Selenium/);
    expect((result as string).match(/Magnesium/g)).toHaveLength(1);
  });

  it('names the directions when only the target weight fails after the goals', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue(GOALS);
    vi.mocked(onboardingService.setTargetWeight).mockRejectedValueOnce(
      new Error('db down')
    );
    const result = await tools.sparky_manage_goals.execute!(
      {
        action: 'set_goals',
        start_date: '2026-06-01',
        calories: 1900,
        weight: 80,
        goal_directions: { calories: 'maximum', protein: 'minimum' },
      },
      opts
    );
    expect(result).toContain(
      'goals set successfully starting from 2026-06-01 and goal directions set (calories: maximum, protein: minimum), but the target weight of 80 kg was NOT saved'
    );
  });

  it('refuses a null or blank goal_directions with nothing else to set', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue(GOALS);
    for (const goalDirections of [null, '', '  ']) {
      const raw = {
        action: 'set_goals' as const,
        start_date: '2026-06-01',
        goal_directions: goalDirections as never,
      };
      // Straight from chat, and as the MCP adapter hands it over after parsing.
      for (const args of [raw, manageGoalsInput.parse(raw)]) {
        const result = await tools.sparky_manage_goals.execute!(args, opts);
        expect(isToolErrorText(result as string)).toBe(true);
        expect(result).toMatch(/goal_directions is empty/);
      }
    }
    expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
  });

  it('ignores a null goal_directions next to goal values', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue(GOALS);
    const result = await tools.sparky_manage_goals.execute!(
      {
        action: 'set_goals',
        calories: 1900,
        goal_directions: null as never,
      },
      opts
    );
    expect(isToolErrorText(result as string)).toBe(false);
    expect(goalService.manageGoalTimeline).toHaveBeenCalled();
    expect(
      nutrientGoalPreferenceService.setGoalPreferences
    ).not.toHaveBeenCalled();
  });

  it('refuses an infinite target band end', () => {
    for (const max of ['Infinity', '1e999']) {
      expect(
        manageGoalsSchema.safeParse({
          action: 'set_goals',
          goal_directions: { calories: { direction: 'target', min: 1, max } },
        }).success
      ).toBe(false);
    }
  });

  it('refuses an empty goal_directions that came through the MCP schema', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue(GOALS);
    const parsed = manageGoalsInput.parse({
      action: 'set_goals',
      goal_directions: {},
    });
    const result = await tools.sparky_manage_goals.execute!(parsed, opts);
    expect(isToolErrorText(result as string)).toBe(true);
    expect(result).toMatch(/goal_directions is empty/);
    expect(goalService.manageGoalTimeline).not.toHaveBeenCalled();
  });

  it('prints an unset added sugars ceiling as not set', async () => {
    vi.mocked(goalService.getUserGoals).mockResolvedValue({
      ...GOALS,
      added_sugars: null,
    });
    vi.mocked(
      nutrientGoalPreferenceService.getEffectiveGoalTypes
    ).mockResolvedValue({
      added_sugars: { goalType: 'maximum', isDefault: true },
    });
    const result = await tools.sparky_manage_goals.execute!(
      { action: 'get_goals', target_date: '2026-06-01' },
      opts
    );
    expect(result).toMatch(/Added sugars:\*\* not set\n/);
  });
});
