import { putCacheRows } from '../../src/offline/cacheStore';
import { CACHE_COLLECTIONS } from '../../src/offline/collections';
import { __setOfflineDbForTests } from '../../src/offline/db';
import { previewFromQueuedMeal } from '../../src/offline/foodEntryPreview';
import {
  FOOD_ENTRY_MEAL_CREATE,
  isQueueableFoodEntryMeal,
} from '../../src/offline/foodEntryMealHandOver';
import type { OfflineDb, OutboxRow } from '../../src/offline/types';
import { createTestDb } from '../helpers/offlineTestDb';

const meal = {
  id: 'meal-1',
  name: 'Chili',
  serving_size: 1,
  serving_unit: 'serving',
  total_servings: 4,
  foods: [
    {
      id: 'i1',
      food_id: 'f1',
      variant_id: 'v1',
      quantity: 500,
      unit: 'g',
      food_name: 'Beef',
      brand: null,
      serving_size: 100,
      serving_unit: 'g',
      calories: 200,
      protein: 20,
      carbs: 0,
      fat: 10,
    },
  ],
};

const row = (payload: object): OutboxRow =>
  ({
    id: 'r1',
    entityId: 'key-1',
    kind: FOOD_ENTRY_MEAL_CREATE,
    payload,
  }) as unknown as OutboxRow;

describe('offline meal weight support', () => {
  let db: OfflineDb & { close(): void };

  beforeEach(async () => {
    db = await createTestDb();
    __setOfflineDbForTests(db);
    await putCacheRows(db, 's1', CACHE_COLLECTIONS.meal, [
      { key: 'meal-1', name: 'Chili', payload: meal },
    ]);
  });

  afterEach(() => {
    __setOfflineDbForTests(null);
    db.close();
  });

  it('previews a queued weight-logged meal scaled by quantity / entry_total_servings', async () => {
    // Full recipe = 500 g beef = 1000 kcal, 100 g protein.
    // Logged 350 g out of a 1000 g batch => 350 kcal, 35 g protein.
    const preview = await previewFromQueuedMeal(
      db,
      's1',
      row({
        meal_template_id: 'meal-1',
        meal_type_id: 'mt',
        entry_date: '2026-12-25',
        name: 'Chili',
        quantity: 350,
        unit: 'g',
        entry_total_servings: 1000,
      })
    );
    expect(preview).not.toBeNull();
    expect(preview?.unit).toBe('g');
    expect(preview?.quantity).toBe(350);
    expect(preview?.calories).toBeCloseTo(350, 4);
    expect(preview?.protein).toBeCloseTo(35, 4);
  });

  it('keeps offline weight logs queueable and previewable when an ingredient variant was deleted', async () => {
    const payload = {
      meal_template_id: 'meal-1',
      meal_type: 'Lunch',
      meal_type_id: 'mt',
      entry_date: '2026-12-25',
      name: 'Chili',
      quantity: 350,
      unit: 'g',
      entry_total_servings: 1000,
      foods: [
        {
          food_id: 'f1',
          variant_id: null,
          quantity: 500,
          unit: 'g',
          food_name: 'Beef',
          serving_size: 100,
          serving_unit: 'g',
          calories: 200,
          protein: 20,
          carbs: 0,
          fat: 10,
        },
      ],
    };

    expect(isQueueableFoodEntryMeal(payload)).toBe(true);

    const preview = await previewFromQueuedMeal(db, 's1', row(payload));
    expect(preview).not.toBeNull();
    expect(preview?.calories).toBeCloseTo(350, 4);
    expect(preview?.protein).toBeCloseTo(35, 4);
  });
});
