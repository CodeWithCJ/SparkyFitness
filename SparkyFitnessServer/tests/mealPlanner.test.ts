import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import {
  copiedPlannerLines,
  linesFromRepeatingPlan,
  mealPlannerRangeQuerySchema,
  plannedNutritionByDay,
  type MealPlannerEntry,
} from '@workspace/shared';

vi.mock('../models/mealPlannerRepository.js', () => ({
  listPlannerRows: vi.fn(),
  getPlannerRow: vi.fn(),
  insertPlannerRows: vi.fn(),
  updatePlannerRow: vi.fn(),
  deletePlannerRow: vi.fn(),
  markPlannerRowLogged: vi.fn(),
  plannerLineLoggedOn: vi.fn().mockResolvedValue(false),
  getRepeatingPlanLines: vi.fn(),
  getActivePlanCoverage: vi.fn().mockResolvedValue(null),
}));
vi.mock('../models/mealRepository.js', () => ({ getMealById: vi.fn() }));
vi.mock('../models/foodRepository.js', () => ({
  default: {
    getFoodById: vi.fn(),
    getFoodVariantById: vi.fn(),
    createFoodEntry: vi.fn(),
  },
}));
vi.mock('../models/shoppingListRepository.js', () => ({
  addShoppingItems: vi.fn(),
  listShoppingItems: vi.fn(),
}));
vi.mock('./../services/foodEntryService.js', () => ({
  default: {
    createFoodEntryMeal: vi.fn(),
    deleteFoodEntryMeal: vi.fn(),
    deleteFoodEntry: vi.fn(),
  },
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

const repo = await import('../models/mealPlannerRepository.js');
const { getMealById } = await import('../models/mealRepository.js');
const foodRepository = (await import('../models/foodRepository.js')).default;
const foodEntryService = (await import('../services/foodEntryService.js'))
  .default;
const { addShoppingItems } =
  await import('../models/shoppingListRepository.js');
const service = await import('../services/mealPlannerService.js');
const routes = (await import('../routes/v2/mealPlannerRoutes.js')).default;
const errorHandler = (await import('../middleware/errorHandler.js')).default;

const MT = '11111111-1111-4111-8111-111111111111';
const MEAL = '22222222-2222-4222-8222-222222222222';

const meal = {
  id: MEAL,
  name: 'Lemon Salmon',
  serving_size: 1,
  serving_unit: 'serving',
  total_servings: 4,
  foods: [
    {
      food_name: 'Salmon',
      food_id: 'f1',
      quantity: 400,
      unit: 'g',
      serving_size: 100,
      calories: 200,
      protein: 20,
      carbs: 0,
      fat: 12,
    },
  ],
};

const row = (
  over: Partial<Awaited<ReturnType<typeof repo.getPlannerRow>>>
) => ({
  id: 'p1',
  plan_date: '2026-12-01',
  meal_type_id: MT,
  kind: 'meal' as const,
  meal_id: MEAL,
  food_id: null,
  variant_id: null,
  quantity: null,
  unit: null,
  note: null,
  name: 'Lemon Salmon',
  logged_food_entry_id: null,
  logged_food_entry_meal_id: null,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getMealById).mockResolvedValue(meal);
});

describe('shared planner helpers', () => {
  it('places a repeating plan on each matching weekday', () => {
    // 2026-11-30 is a Monday (1), 2026-12-02 a Wednesday (3).
    const lines = linesFromRepeatingPlan(
      [
        {
          day_of_week: 1,
          meal_type_id: MT,
          item_type: 'meal',
          meal_id: MEAL,
          food_id: null,
          variant_id: null,
          quantity: null,
          unit: null,
        },
        {
          day_of_week: 3,
          meal_type_id: MT,
          item_type: 'food',
          meal_id: null,
          food_id: 'f1',
          variant_id: 'v1',
          quantity: 150,
          unit: 'g',
        },
      ],
      '2026-11-30',
      '2026-12-07'
    );
    expect(lines.map((l) => [l.kind, l.plan_date])).toEqual([
      ['meal', '2026-11-30'],
      ['food', '2026-12-02'],
      ['meal', '2026-12-07'],
    ]);
  });

  it('copies lines by the distance between the start days, unlogged', () => {
    const entry = {
      ...row({ kind: 'note', meal_id: null, note: 'Leftovers', name: null }),
      nutrition: null,
      logged: true,
    } as MealPlannerEntry;
    expect(copiedPlannerLines([entry], '2026-11-30', '2026-12-07')).toEqual([
      {
        kind: 'note',
        plan_date: '2026-12-08',
        meal_type_id: MT,
        note: 'Leftovers',
      },
    ]);
  });

  it('sums planned nutrition per day', () => {
    const totals = plannedNutritionByDay([
      {
        ...row({}),
        nutrition: { calories: 200, protein: 20, carbs: 5, fat: 10 },
        logged: false,
      },
      {
        ...row({ id: 'p2' }),
        nutrition: { calories: 100, protein: 5, carbs: 10, fat: 2 },
        logged: false,
      },
      { ...row({ id: 'p3', kind: 'note' }), nutrition: null, logged: false },
    ] as MealPlannerEntry[]);
    expect(totals.get('2026-12-01')).toEqual({
      calories: 300,
      protein: 25,
      carbs: 15,
      fat: 12,
    });
  });

  it('allows any date but at most 62 days in one read', () => {
    expect(
      mealPlannerRangeQuerySchema.safeParse({
        start: '2030-01-01',
        end: '2030-03-03',
      }).success
    ).toBe(true);
    expect(
      mealPlannerRangeQuerySchema.safeParse({
        start: '2030-01-01',
        end: '2030-03-04',
      }).success
    ).toBe(false);
  });
});

describe('mealPlannerService', () => {
  it('gives a planned meal one serving of nutrition by default', async () => {
    vi.mocked(repo.listPlannerRows).mockResolvedValue([
      row({}),
      row({ id: 'p2', quantity: 2, unit: 'serving' }),
    ]);
    const entries = await service.listPlanner(
      'owner',
      '2026-12-01',
      '2026-12-01'
    );
    // The whole meal is 800 kcal; one of four servings is 200.
    expect(entries[0]?.nutrition?.calories).toBe(200);
    expect(entries[1]?.nutrition?.calories).toBe(400);
  });

  it('refuses a meal the person cannot see', async () => {
    vi.mocked(getMealById).mockResolvedValue(undefined);
    await expect(
      service.addPlannerLines('owner', [
        {
          kind: 'meal',
          plan_date: '2026-12-01',
          meal_type_id: MT,
          meal_id: MEAL,
        },
      ])
    ).rejects.toMatchObject({ code: 'TARGET_NOT_FOUND' });
    expect(repo.insertPlannerRows).not.toHaveBeenCalled();
  });

  it('logs a planned meal as a logged meal and marks the line', async () => {
    vi.mocked(repo.getPlannerRow).mockResolvedValue(
      row({ quantity: 2, unit: 'serving' })
    );
    vi.mocked(foodEntryService.createFoodEntryMeal).mockResolvedValue({
      id: 'fem1',
    });
    vi.mocked(repo.markPlannerRowLogged).mockResolvedValue(true);
    await service.logPlannerLine('owner', 'owner', 'p1');
    expect(foodEntryService.createFoodEntryMeal).toHaveBeenCalledWith(
      'owner',
      'owner',
      expect.objectContaining({
        meal_template_id: MEAL,
        entry_date: '2026-12-01',
        quantity: 2,
        unit: 'serving',
        _clientMealModelVersion: 2,
      })
    );
    expect(repo.markPlannerRowLogged).toHaveBeenCalledWith(
      'owner',
      'p1',
      { foodEntryMealId: 'fem1' },
      'owner',
      expect.objectContaining({ planDate: expect.any(String) })
    );
  });

  it('logs a planned food as a food entry at its amount', async () => {
    vi.mocked(repo.getPlannerRow).mockResolvedValue(
      row({
        kind: 'food',
        meal_id: null,
        food_id: 'f1',
        variant_id: 'v1',
        quantity: 150,
        unit: 'g',
      })
    );
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: 'f1',
      name: 'Rice',
    });
    vi.mocked(foodRepository.getFoodVariantById).mockResolvedValue({
      id: 'v1',
      food_id: 'f1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 130,
    });
    vi.mocked(foodRepository.createFoodEntry).mockResolvedValue({ id: 'fe1' });
    vi.mocked(repo.markPlannerRowLogged).mockResolvedValue(true);
    await service.logPlannerLine('owner', 'delegate', 'p1');
    expect(foodRepository.createFoodEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'owner',
        food_id: 'f1',
        variant_id: 'v1',
        quantity: 150,
        unit: 'g',
        entry_date: '2026-12-01',
      }),
      'delegate'
    );
    expect(repo.markPlannerRowLogged).toHaveBeenCalledWith(
      'owner',
      'p1',
      { foodEntryId: 'fe1' },
      'delegate',
      expect.objectContaining({ planDate: expect.any(String) })
    );
  });

  it('undoes the diary entry when another request logged the line first', async () => {
    vi.mocked(repo.getPlannerRow).mockResolvedValue(row({}));
    vi.mocked(foodEntryService.createFoodEntryMeal).mockResolvedValue({
      id: 'fem1',
    });
    vi.mocked(repo.markPlannerRowLogged).mockResolvedValue(false);
    await expect(
      service.logPlannerLine('owner', 'owner', 'p1')
    ).rejects.toMatchObject({
      code: 'ALREADY_LOGGED',
    });
    expect(foodEntryService.deleteFoodEntryMeal).toHaveBeenCalledWith(
      'owner',
      'fem1'
    );
  });

  it('does not log a note or a logged line', async () => {
    vi.mocked(repo.getPlannerRow).mockResolvedValueOnce(
      row({ kind: 'note', meal_id: null, note: 'Out' })
    );
    await expect(
      service.logPlannerLine('owner', 'owner', 'p1')
    ).rejects.toMatchObject({
      code: 'NOTE_NOT_LOGGABLE',
    });
    vi.mocked(repo.getPlannerRow).mockResolvedValueOnce(
      row({ logged_food_entry_meal_id: 'fem0' })
    );
    await expect(
      service.logPlannerLine('owner', 'owner', 'p1')
    ).rejects.toMatchObject({
      code: 'ALREADY_LOGGED',
    });
  });

  it('shops for a range, scaling meals to their planned servings', async () => {
    vi.mocked(repo.listPlannerRows).mockResolvedValue([
      row({ quantity: 2, unit: 'serving' }),
      row({
        id: 'p2',
        kind: 'food',
        meal_id: null,
        food_id: 'f9',
        variant_id: 'v9',
        quantity: 2,
        unit: 'piece',
        name: 'Lemon',
      }),
      row({ id: 'p3', kind: 'note', meal_id: null, note: 'Out', name: null }),
    ]);
    vi.mocked(addShoppingItems).mockResolvedValue([]);
    await service.shopForPlannerRange('owner', '2026-12-01', '2026-12-07');
    expect(addShoppingItems).toHaveBeenCalledWith(
      'owner',
      [
        expect.objectContaining({ name: 'Salmon', quantity: 200, unit: 'g' }),
        { name: 'Lemon', quantity: 2, unit: 'piece', food_id: 'f9' },
      ],
      'owner'
    );
  });

  it("fills from a repeating plan only when it is the person's", async () => {
    vi.mocked(repo.getRepeatingPlanLines).mockResolvedValue(null);
    await expect(
      service.fillFromRepeatingPlan('owner', 'tpl', '2026-12-01', '2026-12-07')
    ).rejects.toMatchObject({ code: 'TEMPLATE_NOT_FOUND' });
  });

  it('skips the dates an active repeating plan already covers', async () => {
    vi.mocked(repo.getRepeatingPlanLines).mockResolvedValue([
      {
        day_of_week: 0,
        meal_type_id: 'mt',
        item_type: 'meal',
        meal_id: 'm1',
        food_id: null,
        variant_id: null,
        quantity: null,
        unit: null,
      },
    ]);
    vi.mocked(repo.getActivePlanCoverage).mockResolvedValue({
      start: '2026-12-01',
      end: null,
    });
    const added = await service.fillFromRepeatingPlan(
      'owner',
      'tpl',
      '2026-12-01',
      '2026-12-31'
    );
    expect(added).toEqual([]);
    vi.mocked(repo.getActivePlanCoverage).mockResolvedValue(null);
  });
});

describe('meal planner routes', () => {
  let actingAs = 'owner';
  const app = express();
  app.use(express.json());
  app.use(
    (
      req: express.Request,
      _res: express.Response,
      next: express.NextFunction
    ) => {
      req.userId = 'owner';
      req.authenticatedUserId = actingAs;
      req.originalUserId = actingAs;
      next();
    }
  );
  app.use('/api/v2/meal-planner', routes);
  app.use(errorHandler);

  beforeEach(() => {
    actingAs = 'owner';
  });

  it('rejects a range over 62 days', async () => {
    const res = await request(app).get(
      '/api/v2/meal-planner?start=2026-01-01&end=2026-06-01'
    );
    expect(res.status).toBe(400);
  });

  it('plans a note and lists it', async () => {
    vi.mocked(repo.insertPlannerRows).mockResolvedValue(['p1']);
    vi.mocked(repo.getPlannerRow).mockResolvedValue(
      row({ kind: 'note', meal_id: null, note: 'Eating out', name: null })
    );
    const res = await request(app).post('/api/v2/meal-planner/entries').send({
      kind: 'note',
      plan_date: '2027-03-01',
      meal_type_id: MT,
      note: ' Eating out ',
    });
    expect(res.status).toBe(201);
    expect(repo.insertPlannerRows).toHaveBeenCalledWith(
      'owner',
      [
        {
          kind: 'note',
          plan_date: '2027-03-01',
          meal_type_id: MT,
          note: 'Eating out',
        },
      ],
      'owner'
    );
    expect(res.body).toMatchObject({
      kind: 'note',
      logged: false,
      nutrition: null,
    });
  });

  it('answers 404 with a code for a missing line', async () => {
    vi.mocked(repo.deletePlannerRow).mockResolvedValue(false);
    const res = await request(app).delete('/api/v2/meal-planner/entries/x');
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('ENTRY_NOT_FOUND');
  });

  it('keeps adding to the shopping list to the owner', async () => {
    actingAs = 'delegate';
    const res = await request(app)
      .post('/api/v2/meal-planner/shopping-list')
      .send({ start: '2026-12-01', end: '2026-12-07' });
    expect(res.status).toBe(403);
    expect(addShoppingItems).not.toHaveBeenCalled();
  });
});
