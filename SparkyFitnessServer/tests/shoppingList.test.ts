import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import { planShoppingListAdd } from '@workspace/shared';
import errorHandler from '../middleware/errorHandler.js';
import shoppingListRoutes from '../routes/v2/shoppingListRoutes.js';
import {
  addShoppingItems,
  clearShoppingItems,
  deleteShoppingItem,
  listShoppingItems,
  updateShoppingItem,
  ShoppingListFullError,
} from '../models/shoppingListRepository.js';
import {
  addMealToShoppingList,
  shoppingItemsForMeal,
  ShoppingListIngredientUnavailableError,
  ShoppingListMealNotFoundError,
} from '../services/shoppingListService.js';

vi.mock('../models/shoppingListRepository.js', () => {
  class ShoppingListFullError extends Error {}
  class ShoppingListQuantityError extends Error {}
  return {
    ShoppingListFullError,
    ShoppingListQuantityError,
    addShoppingItems: vi.fn(),
    clearShoppingItems: vi.fn(),
    deleteShoppingItem: vi.fn(),
    listShoppingItems: vi.fn(),
    updateShoppingItem: vi.fn(),
  };
});
vi.mock('../services/shoppingListService.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../services/shoppingListService.js')>();
  return { ...actual, addMealToShoppingList: vi.fn() };
});

describe('planShoppingListAdd', () => {
  const existing = [
    {
      id: 'a',
      name: 'Milk',
      quantity: 500,
      unit: 'ml',
      checked: false,
      food_id: 'food-milk',
    },
    {
      id: 'b',
      name: 'Eggs',
      quantity: 6,
      unit: null,
      checked: true,
      food_id: null,
    },
  ];

  it('adds to an unticked line for the same food and unit', () => {
    expect(
      planShoppingListAdd(existing, [
        { name: 'Whole milk', quantity: 250, unit: 'ml', food_id: 'food-milk' },
      ])
    ).toEqual({ updates: [{ id: 'a', quantity: 750 }], inserts: [] });
  });

  it('never adds to a ticked line and merges new lines by name', () => {
    expect(
      planShoppingListAdd(existing, [
        { name: 'eggs', quantity: 2 },
        { name: 'Eggs ', quantity: 3 },
        { name: 'Milk', quantity: 1, unit: 'l', food_id: 'food-milk' },
      ])
    ).toEqual({
      updates: [],
      inserts: [
        { name: 'eggs', quantity: 5 },
        { name: 'Milk', quantity: 1, unit: 'l', food_id: 'food-milk' },
      ],
    });
  });

  it('keeps a line without an amount', () => {
    expect(
      planShoppingListAdd([], [{ name: 'Salt' }, { name: 'salt' }])
    ).toEqual({ updates: [], inserts: [{ name: 'Salt', quantity: null }] });
  });
});

describe('shoppingItemsForMeal', () => {
  const meal = {
    id: 'meal-1',
    total_servings: 2,
    foods: [
      { food_id: 'f1', food_name: 'Salmon', quantity: 400, unit: 'g' },
      {
        item_type: 'meal',
        food_id: null,
        child_meal_name: 'Rice',
        quantity: 1,
        unit: 'serving',
      },
    ],
  };

  it('scales each ingredient to the servings asked for', () => {
    expect(shoppingItemsForMeal(meal, 3)).toEqual([
      {
        name: 'Salmon',
        quantity: 600,
        unit: 'g',
        food_id: 'f1',
        meal_id: 'meal-1',
      },
      {
        name: 'Rice',
        quantity: 1.5,
        unit: 'serving',
        food_id: null,
        meal_id: 'meal-1',
      },
    ]);
  });

  it('refuses an ingredient whose food has no readable name', () => {
    expect(() =>
      shoppingItemsForMeal({
        ...meal,
        foods: [{ food_id: 'f3', food_name: '  ', quantity: 1, unit: 'g' }],
      })
    ).toThrow(ShoppingListIngredientUnavailableError);
  });

  it('uses the recipe yield by default', () => {
    expect(shoppingItemsForMeal(meal)[0]?.quantity).toBe(400);
  });
});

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
app.use('/api/v2/shopping-list', shoppingListRoutes);
app.use(errorHandler);

const item = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Milk',
  quantity: 1,
  unit: 'l',
  checked: false,
  food_id: null,
  meal_id: null,
  meal_name: null,
  created_at: '2026-11-29T00:00:00.000Z',
};

describe('shopping list routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actingAs = 'owner';
  });

  it('lists the items', async () => {
    vi.mocked(listShoppingItems).mockResolvedValue([item]);
    const res = await request(app).get('/api/v2/shopping-list');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [item] });
  });

  it('refuses someone acting for the owner', async () => {
    actingAs = 'delegate';
    const res = await request(app).get('/api/v2/shopping-list');
    expect(res.status).toBe(403);
    expect(listShoppingItems).not.toHaveBeenCalled();
  });

  it('adds items, trimming names and dropping a blank unit', async () => {
    vi.mocked(addShoppingItems).mockResolvedValue([item]);
    const res = await request(app)
      .post('/api/v2/shopping-list/items')
      .send({ items: [{ name: ' Milk ', quantity: 1, unit: ' ' }] });
    expect(res.status).toBe(200);
    expect(addShoppingItems).toHaveBeenCalledWith(
      'owner',
      [{ name: 'Milk', quantity: 1, unit: null }],
      'owner'
    );
  });

  it('rejects an empty name and a full list', async () => {
    expect(
      (
        await request(app)
          .post('/api/v2/shopping-list/items')
          .send({ items: [{ name: '  ' }] })
      ).status
    ).toBe(400);
    vi.mocked(addShoppingItems).mockRejectedValue(new ShoppingListFullError());
    const res = await request(app)
      .post('/api/v2/shopping-list/items')
      .send({ items: [{ name: 'Bread' }] });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('LIST_FULL');
  });

  it('adds a recipe and answers 404 for one the person cannot see', async () => {
    vi.mocked(addMealToShoppingList).mockResolvedValue([item]);
    const mealId = '22222222-2222-4222-8222-222222222222';
    const ok = await request(app)
      .post('/api/v2/shopping-list/meals')
      .send({ meal_id: mealId, servings: 4 });
    expect(ok.status).toBe(200);
    expect(addMealToShoppingList).toHaveBeenCalledWith(
      'owner',
      mealId,
      4,
      'owner'
    );

    vi.mocked(addMealToShoppingList).mockRejectedValue(
      new ShoppingListMealNotFoundError()
    );
    const missing = await request(app)
      .post('/api/v2/shopping-list/meals')
      .send({ meal_id: mealId });
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('MEAL_NOT_FOUND');
  });

  it('ticks a line and answers 404 for a missing one', async () => {
    vi.mocked(updateShoppingItem).mockResolvedValueOnce({
      ...item,
      checked: true,
    });
    const res = await request(app)
      .patch(`/api/v2/shopping-list/items/${item.id}`)
      .send({ checked: true });
    expect(res.status).toBe(200);
    expect(res.body.checked).toBe(true);

    vi.mocked(updateShoppingItem).mockResolvedValueOnce(null);
    expect(
      (
        await request(app)
          .patch(`/api/v2/shopping-list/items/${item.id}`)
          .send({ checked: false })
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(`/api/v2/shopping-list/items/${item.id}`)
          .send({})
      ).status
    ).toBe(400);
  });

  it('deletes a line and clears ticked lines', async () => {
    vi.mocked(deleteShoppingItem).mockResolvedValue(true);
    expect(
      (await request(app).delete(`/api/v2/shopping-list/items/${item.id}`))
        .status
    ).toBe(204);
    vi.mocked(clearShoppingItems).mockResolvedValue(3);
    const res = await request(app).delete(
      '/api/v2/shopping-list/items?checked=true'
    );
    expect(res.body).toEqual({ deleted: 3 });
    expect(clearShoppingItems).toHaveBeenCalledWith(
      'owner',
      'checked',
      'owner'
    );
  });
});
