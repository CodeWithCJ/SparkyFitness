import {
  computeFoodNutritionDelta,
  computeProjectedDailyTotals,
  type LiveDailyBaseline,
} from '@workspace/shared';
import { computeMultiAddLiveDelta } from '../../src/utils/multiAddFoodEntries';

const BASELINE: LiveDailyBaseline = {
  eaten: 1200,
  remaining: 800,
  goal: 2000,
  protein: { consumed: 80, goal: 150 },
  carbs: { consumed: 120, goal: 220 },
  fat: { consumed: 40, goal: 70 },
  fiber: { consumed: 15, goal: 30 },
};

describe('computeFoodNutritionDelta', () => {
  it('returns next values unchanged when previous is omitted', () => {
    expect(
      computeFoodNutritionDelta({
        calories: 350,
        protein: 30,
        carbs: 25,
        fat: 12,
        fiber: 4,
      })
    ).toEqual({
      calories: 350,
      protein: 30,
      carbs: 25,
      fat: 12,
      fiber: 4,
    });
  });

  it('subtracts previous values for same-day edits', () => {
    expect(
      computeFoodNutritionDelta(
        { calories: 500, protein: 40, carbs: 50, fat: 15, fiber: 6 },
        { calories: 300, protein: 25, carbs: 30, fat: 10, fiber: 3 }
      )
    ).toEqual({
      calories: 200,
      protein: 15,
      carbs: 20,
      fat: 5,
      fiber: 3,
    });
  });

  it('treats non-finite values as 0', () => {
    expect(
      computeFoodNutritionDelta(
        { calories: Number.NaN, protein: Number.POSITIVE_INFINITY },
        { calories: 100 }
      )
    ).toEqual({
      calories: -100,
      protein: 0,
      carbs: 0,
      fat: 0,
      fiber: 0,
    });
  });
});

describe('computeProjectedDailyTotals', () => {
  it('projects adding a food onto the baseline', () => {
    const result = computeProjectedDailyTotals(BASELINE, {
      calories: 400,
      protein: 35,
      carbs: 40,
      fat: 10,
      fiber: 5,
    });

    expect(result.calories).toEqual({
      eaten: 1600,
      budget: 2000,
      remaining: 400,
      hasGoal: true,
      progress: 0.8,
    });
    expect(result.protein).toEqual({ consumed: 115, goal: 150, remaining: 35 });
    expect(result.carbs).toEqual({ consumed: 160, goal: 220, remaining: 60 });
    expect(result.fat).toEqual({ consumed: 50, goal: 70, remaining: 20 });
    expect(result.fiber).toEqual({ consumed: 20, goal: 30, remaining: 10 });
  });

  it('handles negative deltas when reducing an edited entry without double-counting', () => {
    const delta = computeFoodNutritionDelta(
      { calories: 200, protein: 20, carbs: 10, fat: 5, fiber: 2 },
      { calories: 400, protein: 40, carbs: 20, fat: 10, fiber: 4 }
    );
    const result = computeProjectedDailyTotals(BASELINE, delta);

    expect(result.calories.eaten).toBe(1000);
    expect(result.calories.remaining).toBe(1000);
    expect(result.protein.consumed).toBe(60);
    expect(result.carbs.consumed).toBe(110);
    expect(result.fat.consumed).toBe(35);
    expect(result.fiber.consumed).toBe(13);
  });

  it('allows negative remaining calories and macros when over goal', () => {
    const result = computeProjectedDailyTotals(BASELINE, {
      calories: 1000,
      protein: 80,
    });

    expect(result.calories.eaten).toBe(2200);
    expect(result.calories.remaining).toBe(-200);
    expect(result.calories.progress).toBe(1.1);
    expect(result.protein.consumed).toBe(160);
    expect(result.protein.remaining).toBe(-10);
  });

  it('clamps consumed values to 0 when negative delta exceeds baseline', () => {
    const result = computeProjectedDailyTotals(BASELINE, {
      calories: -2000,
      protein: -500,
    });

    expect(result.calories.eaten).toBe(0);
    expect(result.calories.budget).toBe(2000);
    expect(result.protein.consumed).toBe(0);
  });

  it('handles missing goals (goal = 0)', () => {
    const noGoalBaseline: LiveDailyBaseline = {
      eaten: 500,
      remaining: -500,
      goal: 0,
      protein: { consumed: 30, goal: 0 },
      carbs: { consumed: 50, goal: 0 },
      fat: { consumed: 20, goal: 0 },
      fiber: { consumed: 5, goal: 0 },
    };
    const result = computeProjectedDailyTotals(noGoalBaseline, {
      calories: 250,
      protein: 20,
    });

    expect(result.calories).toEqual({
      eaten: 750,
      budget: 0,
      remaining: -750,
      hasGoal: false,
      progress: 0,
    });
    expect(result.protein).toEqual({ consumed: 50, goal: 0, remaining: 0 });
  });
});

describe('computeMultiAddLiveDelta', () => {
  it('does not fall back to default_variant dietary_fiber when a non-default variant omits it', () => {
    const delta = computeMultiAddLiveDelta([
      {
        food: {
          default_variant: {
            id: 'v-default',
            serving_size: 100,
            serving_unit: 'g',
            calories: 200,
            protein: 10,
            carbs: 20,
            fat: 5,
            dietary_fiber: 8,
          },
        },
        variant: {
          id: 'v-custom',
          serving_size: 30,
          serving_unit: 'g',
          calories: 60,
          protein: 3,
          carbs: 6,
          fat: 1.5,
          dietary_fiber: undefined,
        },
        quantityText: '30',
      },
    ]);

    expect(delta).toEqual({
      calories: 60,
      protein: 3,
      carbs: 6,
      fat: 1.5,
      fiber: 0,
    });
  });

  it('skips unknown-outcome rows', () => {
    const delta = computeMultiAddLiveDelta([
      {
        food: {
          default_variant: {
            id: 'v1',
            serving_size: 100,
            serving_unit: 'g',
            calories: 200,
            protein: 10,
            carbs: 20,
            fat: 5,
            dietary_fiber: 4,
          },
        },
        quantityText: '100',
        outcome: 'unknown',
      },
    ]);

    expect(delta).toEqual({
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      fiber: 0,
    });
  });
});
