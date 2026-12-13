import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockQuery = vi.fn();
const mockRelease = vi.fn();

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn().mockResolvedValue({
    query: (...args: unknown[]) => mockQuery(...args),
    release: (...args: unknown[]) => mockRelease(...args),
  }),
  getSystemClient: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import foodEntryDb from '../models/foodEntry.js';

const ENTRY_ID = '11111111-1111-4111-8111-111111111111';
const MEAL_ID = '22222222-2222-4222-8222-222222222222';
const MEAL_TYPE_ID = '33333333-3333-4333-8333-333333333333';

const snapshot = {
  food_name: 'Chicken Tikka Masala',
  brand_name: null,
  serving_size: 100,
  serving_unit: 'g',
  calories: 480,
  protein: 64,
  carbs: 8,
  fat: 19,
  saturated_fat: 9,
  polyunsaturated_fat: 1.5,
  monounsaturated_fat: 5,
  trans_fat: 0.5,
  cholesterol: 180,
  sodium: 550,
  potassium: 500,
  dietary_fiber: 1.5,
  sugars: 4,
  vitamin_a: 80,
  vitamin_c: 12,
  calcium: 60,
  iron: 2,
  glycemic_index: null,
  custom_nutrients: {},
  caffeine_mg: 0,
  water_ml: 0,
  alcohol_g: 0,
};

describe('foodEntry.updateFoodEntry atomic parent meal sync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('commits component update, parent meal update, and sibling sync in one transaction', async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE food_entries SET')) {
        return { rows: [{ id: ENTRY_ID, food_entry_meal_id: MEAL_ID }] };
      }
      if (sql.includes('UPDATE food_entry_meals')) {
        return { rows: [{ id: MEAL_ID }] };
      }
      return { rows: [] };
    });

    const updated = await foodEntryDb.updateFoodEntry(
      ENTRY_ID,
      'user-1',
      'user-1',
      { entry_time: '13:30', meal_type_id: MEAL_TYPE_ID } as never,
      snapshot as never,
      { entryTime: '13:30', mealTypeId: MEAL_TYPE_ID }
    );

    expect(updated).toEqual({ id: ENTRY_ID, food_entry_meal_id: MEAL_ID });
    const sqls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sqls[0]).toBe('BEGIN');
    expect(sqls[1]).toContain('FOR UPDATE');
    expect(sqls[2]).toContain('UPDATE food_entries SET');
    expect(sqls[3]).toContain('UPDATE food_entry_meals');
    expect(sqls[4]).toContain('WHERE food_entry_meal_id = $4');
    expect(sqls[5]).toBe('COMMIT');
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it('rolls back the component update when the parent meal update fails', async () => {
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE food_entries SET')) {
        return { rows: [{ id: ENTRY_ID, food_entry_meal_id: MEAL_ID }] };
      }
      if (sql.includes('UPDATE food_entry_meals')) {
        return { rows: [] };
      }
      return { rows: [] };
    });

    await expect(
      foodEntryDb.updateFoodEntry(
        ENTRY_ID,
        'user-1',
        'user-1',
        { entry_time: '13:30' } as never,
        snapshot as never,
        { entryTime: '13:30' }
      )
    ).rejects.toThrow('Food entry meal not found or not authorized to update.');

    const sqls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sqls).toContain('BEGIN');
    expect(sqls).toContain('ROLLBACK');
    expect(sqls).not.toContain('COMMIT');
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });
});
