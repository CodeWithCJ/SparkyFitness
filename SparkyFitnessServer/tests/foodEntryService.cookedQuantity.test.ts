import { beforeEach, describe, expect, it, vi } from 'vitest';
import foodEntryService, {
  copyFoodEntries,
} from '../services/foodEntryService.js';
import foodRepository from '../models/foodRepository.js';
import mealTypeRepository from '../models/mealType.js';
import foodEntryMealRepository from '../models/foodEntryMealRepository.js';
import { createMockDbClient } from './helpers/mockDbClient.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../models/foodRepository.js', () => ({
  default: {
    createFoodEntry: vi.fn(),
    getFoodEntryOwnerId: vi.fn(),
    getFoodEntryById: vi.fn(),
    getFoodById: vi.fn(),
    getFoodVariantById: vi.fn(),
    updateFoodEntry: vi.fn(),
    getLastCookedFoodEntry: vi.fn(),
    getFoodEntriesByDateAndMealType: vi.fn(),
    getFoodEntryByDetails: vi.fn(),
    bulkCreateFoodEntries: vi.fn(),
  },
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: async () => 'UTC',
}));
vi.mock('../models/mealType.js');
vi.mock('../models/foodEntryMealRepository');
vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

const ENTRY_ID = '33333333-3333-4333-8333-333333333333';

/** Rice logged cooked: 300 g on the plate, 120 g raw (2.5x). */
const cookedEntry = {
  id: ENTRY_ID,
  food_id: null,
  variant_id: null,
  meal_type_id: '66666666-6666-4666-8666-666666666666',
  quantity: 120,
  unit: 'g',
  cooked_quantity: 300,
  entry_date: '2026-11-13',
  entry_time: null,
  notes: null,
  food_name: 'Rice, dry',
  brand_name: null,
  serving_size: 100,
  serving_unit: 'g',
  calories: 360,
};

function storedEntry(overrides: Record<string, unknown> = {}) {
  vi.mocked(foodRepository.getFoodEntryOwnerId).mockResolvedValue('user-1');
  vi.mocked(foodRepository.getFoodEntryById).mockResolvedValue({
    ...cookedEntry,
    ...overrides,
  });
  vi.mocked(foodRepository.updateFoodEntry).mockResolvedValue(cookedEntry);
  vi.mocked(getClient).mockRejectedValue(new Error('no linked water entry'));
}

async function updatedCookedQuantity(body: Record<string, unknown>) {
  await foodEntryService.updateFoodEntry('user-1', 'user-1', ENTRY_ID, body);
  return vi.mocked(foodRepository.updateFoodEntry).mock.calls[0]![3]
    .cooked_quantity;
}

describe('cooked_quantity on create (#3534)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(foodRepository.createFoodEntry).mockResolvedValue({ id: 'new' });
  });

  it('passes a cooked weight for a weight unit through', async () => {
    await foodEntryService.createFoodEntry('user-1', 'user-1', {
      quantity: 120,
      unit: 'g',
      cooked_quantity: 300,
    });
    expect(foodRepository.createFoodEntry).toHaveBeenCalledWith(
      expect.objectContaining({ quantity: 120, cooked_quantity: 300 }),
      'user-1'
    );
  });

  it('rejects a cooked weight on a non-weight unit with 400', async () => {
    await expect(
      foodEntryService.createFoodEntry('user-1', 'user-1', {
        quantity: 1,
        unit: 'cup',
        cooked_quantity: 150,
      })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(foodRepository.createFoodEntry).not.toHaveBeenCalled();
  });

  it('allows null on any unit', async () => {
    await foodEntryService.createFoodEntry('user-1', 'user-1', {
      quantity: 1,
      unit: 'cup',
      cooked_quantity: null,
    });
    expect(foodRepository.createFoodEntry).toHaveBeenCalled();
  });
});

describe('cooked_quantity on update (#3534)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storedEntry();
  });

  it('keeps the stored value when neither quantity nor unit change', async () => {
    // The image route and a note edit send neither key.
    expect(await updatedCookedQuantity({ notes: 'leftovers' })).toBe(300);
  });

  it('keeps it when the web edit dialog resends the same quantity and unit', async () => {
    expect(
      await updatedCookedQuantity({ quantity: 120, unit: 'g', notes: null })
    ).toBe(300);
  });

  it('takes a new value sent together with the quantity', async () => {
    expect(
      await updatedCookedQuantity({ quantity: 80, cooked_quantity: 200 })
    ).toBe(200);
  });

  it('clears it when the quantity changes on its own', async () => {
    // Jerrys-modz in #3534: a stale cooked weight would skew the next factor.
    expect(await updatedCookedQuantity({ quantity: 150 })).toBeNull();
  });

  it('clears it when the unit changes on its own', async () => {
    expect(
      await updatedCookedQuantity({ quantity: 120, unit: 'oz' })
    ).toBeNull();
  });

  it('clears it on an explicit null', async () => {
    expect(await updatedCookedQuantity({ cooked_quantity: null })).toBeNull();
  });

  it('rejects a cooked weight sent for a non-weight unit', async () => {
    await expect(
      foodEntryService.updateFoodEntry('user-1', 'user-1', ENTRY_ID, {
        quantity: 1,
        unit: 'cup',
        cooked_quantity: 150,
      })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(foodRepository.updateFoodEntry).not.toHaveBeenCalled();
  });

  it('stays null for an entry that was never weighed cooked', async () => {
    storedEntry({ cooked_quantity: null });
    expect(await updatedCookedQuantity({ notes: 'x' })).toBeNull();
  });
});

describe('getLastCookedFoodEntry (#3534)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('maps the row to the API shape', async () => {
    vi.mocked(foodRepository.getLastCookedFoodEntry).mockResolvedValue({
      id: 'entry-9',
      entry_date: '2026-11-13',
      quantity: '120',
      unit: 'g',
      cooked_quantity: '300',
    });
    await expect(
      foodEntryService.getLastCookedFoodEntry('user-1', 'food-1')
    ).resolves.toEqual({
      id: 'entry-9',
      entry_date: '2026-11-13',
      quantity: 120,
      unit: 'g',
      cooked_quantity: 300,
    });
  });

  it('returns null when there is none', async () => {
    vi.mocked(foodRepository.getLastCookedFoodEntry).mockResolvedValue(null);
    await expect(
      foodEntryService.getLastCookedFoodEntry('user-1', 'food-1')
    ).resolves.toBeNull();
  });
});

const client = createMockDbClient([]);

describe('copying a meal keeps cooked_quantity (#3534)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getClient).mockResolvedValue(client);
    vi.mocked(mealTypeRepository.getAllMealTypes).mockResolvedValue([
      { id: 'meal-lunch', name: 'Lunch', user_id: null },
    ]);
    vi.mocked(foodRepository.getFoodEntryByDetails).mockResolvedValue(
      undefined
    );
    vi.mocked(foodRepository.bulkCreateFoodEntries).mockResolvedValue([]);
  });

  it('carries the cooked weight to the copied entry', async () => {
    vi.mocked(foodRepository.getFoodEntriesByDateAndMealType).mockResolvedValue(
      [
        { ...cookedEntry, food_id: 'food-rice', food_entry_meal_id: null },
        {
          ...cookedEntry,
          id: 'milk',
          food_id: 'food-milk',
          unit: 'cup',
          quantity: 1,
          cooked_quantity: null,
          food_entry_meal_id: null,
        },
      ]
    );
    await copyFoodEntries(
      'user-1',
      'user-1',
      '2026-11-13',
      'Lunch',
      '2026-11-14',
      'Lunch'
    );
    expect(foodRepository.bulkCreateFoodEntries).toHaveBeenCalledWith(
      [
        expect.objectContaining({ food_id: 'food-rice', cooked_quantity: 300 }),
        expect.objectContaining({
          food_id: 'food-milk',
          cooked_quantity: null,
        }),
      ],
      'user-1',
      { client }
    );
  });
});

describe('copying a meal reuses an existing target container (#3679)', () => {
  const ORIGINAL_MEAL = {
    id: 'orig-meal',
    user_id: 'user-1',
    meal_template_id: null,
    meal_type_id: 'meal-breakfast',
    entry_date: '2026-11-13',
    entry_time: '08:00',
    name: 'Breakfast',
    description: null,
    notes: null,
    quantity: 1,
    unit: 'g',
  };
  const GROUPED_ENTRY = {
    ...cookedEntry,
    food_id: 'food-oatmeal',
    food_entry_meal_id: 'orig-meal',
    entry_time: '08:00',
  };

  const lock = [
    expect.stringContaining('pg_advisory_xact_lock'),
    ['user-1', '2026-11-14', 'meal-breakfast'],
  ];

  function setupCopy() {
    vi.clearAllMocks();
    vi.mocked(getClient).mockResolvedValue(client);
    vi.mocked(mealTypeRepository.getAllMealTypes).mockResolvedValue([
      { id: 'meal-breakfast', name: 'Breakfast', user_id: null },
    ]);
    vi.mocked(foodRepository.getFoodEntriesByDateAndMealType).mockResolvedValue(
      [GROUPED_ENTRY]
    );
    vi.mocked(foodEntryMealRepository.getFoodEntryMealById).mockResolvedValue(
      ORIGINAL_MEAL
    );
    vi.mocked(foodRepository.getFoodEntryByDetails).mockResolvedValue(
      undefined
    );
    vi.mocked(foodRepository.bulkCreateFoodEntries).mockResolvedValue([]);
  }

  it('uses the new time for the meal, its foods and retry matching', async () => {
    setupCopy();
    const meal = {
      ...ORIGINAL_MEAL,
      id: 'new-meal',
      entry_date: '2026-11-14',
      entry_time: '10:45:00',
    };
    vi.mocked(foodEntryMealRepository.getFoodEntryMealsByDate)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([meal]);
    vi.mocked(
      foodEntryMealRepository.createFoodEntryMealWithClient
    ).mockResolvedValue(meal);
    vi.mocked(foodRepository.getFoodEntryByDetails)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ id: 'already-copied' });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-11-14T10:45:13Z'));
      const copy = () =>
        copyFoodEntries(
          'user-1',
          'user-1',
          '2026-11-13',
          'Breakfast',
          '2026-11-14',
          'Breakfast',
          true
        );
      await copy();
      expect(await copy()).toEqual([]);
      expect(foodRepository.bulkCreateFoodEntries).toHaveBeenCalledTimes(1);
      expect(
        foodEntryMealRepository.createFoodEntryMealWithClient
      ).toHaveBeenCalledTimes(1);
      expect(
        foodEntryMealRepository.createFoodEntryMealWithClient
      ).toHaveBeenCalledWith(
        client,
        expect.objectContaining({ entry_time: '10:45:00' }),
        'user-1',
        null
      );
      expect(foodRepository.bulkCreateFoodEntries).toHaveBeenLastCalledWith(
        [
          expect.objectContaining({
            entry_time: '10:45:00',
            food_entry_meal_id: 'new-meal',
          }),
        ],
        'user-1',
        { client }
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('creates a container when the target date is empty', async () => {
    setupCopy();
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDate
    ).mockResolvedValue([]);
    vi.mocked(
      foodEntryMealRepository.createFoodEntryMealWithClient
    ).mockResolvedValue({
      id: 'new-meal',
    });
    await copyFoodEntries(
      'user-1',
      'user-1',
      '2026-11-13',
      'Breakfast',
      '2026-11-14',
      'Breakfast'
    );
    expect(
      foodEntryMealRepository.createFoodEntryMealWithClient
    ).toHaveBeenCalledTimes(1);
    expect(foodRepository.bulkCreateFoodEntries).toHaveBeenCalledWith(
      [expect.objectContaining({ food_entry_meal_id: 'new-meal' })],
      'user-1',
      { client }
    );
    expect(client.query.mock.calls).toEqual([['BEGIN'], lock, ['COMMIT']]);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('rolls back the new container when writing its foods fails', async () => {
    setupCopy();
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDate
    ).mockResolvedValue([]);
    vi.mocked(
      foodEntryMealRepository.createFoodEntryMealWithClient
    ).mockResolvedValue({ id: 'new-meal' });
    vi.mocked(foodRepository.bulkCreateFoodEntries).mockRejectedValueOnce(
      new Error('insert failed')
    );
    await expect(
      copyFoodEntries(
        'user-1',
        'actor',
        '2026-11-13',
        'Breakfast',
        '2026-11-14',
        'Breakfast'
      )
    ).rejects.toThrow('insert failed');
    expect(getClient).toHaveBeenCalledWith('user-1', 'actor');
    expect(foodEntryMealRepository.getFoodEntryMealById).toHaveBeenCalledWith(
      'orig-meal',
      'user-1',
      client
    );
    expect(
      foodEntryMealRepository.getFoodEntryMealsByDate
    ).toHaveBeenCalledWith('user-1', '2026-11-14', client);
    expect(
      foodEntryMealRepository.createFoodEntryMealWithClient
    ).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ entry_date: '2026-11-14' }),
      'actor',
      null
    );
    expect(foodRepository.bulkCreateFoodEntries).toHaveBeenCalledWith(
      [expect.objectContaining({ food_entry_meal_id: 'new-meal' })],
      'user-1',
      { client }
    );
    expect(client.query.mock.calls).toEqual([['BEGIN'], lock, ['ROLLBACK']]);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('preserves the insert error and discards the client once if rollback also fails', async () => {
    setupCopy();
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDate
    ).mockResolvedValue([]);
    vi.mocked(
      foodEntryMealRepository.createFoodEntryMealWithClient
    ).mockResolvedValue({ id: 'new-meal' });

    // An insert can fail just before the connection drops. If ROLLBACK then
    // fails, callers still need the original cause. Discard the connection
    // because its transaction state is unknown. A second release in finally
    // would itself throw and mask the insert error.
    const insertError = new Error('insert failed');
    vi.mocked(foodRepository.bulkCreateFoodEntries).mockRejectedValueOnce(
      insertError
    );
    client.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(new Error('connection lost during rollback'));

    await expect(
      copyFoodEntries(
        'user-1',
        'user-1',
        '2026-11-13',
        'Breakfast',
        '2026-11-14',
        'Breakfast'
      )
    ).rejects.toBe(insertError);
    expect(client.query.mock.calls).toEqual([['BEGIN'], lock, ['ROLLBACK']]);
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('finishes a duplicate-only copy without inserting foods', async () => {
    setupCopy();
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDate
    ).mockResolvedValue([ORIGINAL_MEAL]);
    vi.mocked(foodRepository.getFoodEntryByDetails).mockResolvedValue({
      id: 'already-copied',
    });
    await expect(
      copyFoodEntries(
        'user-1',
        'user-1',
        '2026-11-13',
        'Breakfast',
        '2026-11-14',
        'Breakfast'
      )
    ).resolves.toEqual([]);
    expect(foodRepository.bulkCreateFoodEntries).not.toHaveBeenCalled();
    expect(client.query.mock.calls).toEqual([['BEGIN'], lock, ['COMMIT']]);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('reuses the container a failed copy already made, so a retry does not duplicate', async () => {
    setupCopy();
    // A prior copy created the container but its entry write failed, so the
    // retry lands on a date that already holds the container.
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDate
    ).mockResolvedValue([
      {
        id: 'new-meal',
        name: 'Breakfast',
        entry_time: '08:00',
        meal_type_id: 'meal-breakfast',
      },
    ]);
    await copyFoodEntries(
      'user-1',
      'user-1',
      '2026-11-13',
      'Breakfast',
      '2026-11-14',
      'Breakfast'
    );
    expect(
      foodEntryMealRepository.createFoodEntryMealWithClient
    ).not.toHaveBeenCalled();
    // The per-entry check is scoped to the reused container, so it matches
    // there and the entry is linked to it.
    expect(foodRepository.getFoodEntryByDetails).toHaveBeenCalledWith(
      'user-1',
      'food-oatmeal',
      'meal-breakfast',
      '2026-11-14',
      null,
      'new-meal',
      client
    );
    expect(foodRepository.bulkCreateFoodEntries).toHaveBeenCalledWith(
      [expect.objectContaining({ food_entry_meal_id: 'new-meal' })],
      'user-1',
      { client }
    );
  });

  it('keeps two same-key source containers distinct on an empty target', async () => {
    setupCopy();
    // Two source containers share name, time and meal type but differ in
    // quantity/notes (e.g. two "Breakfast" bowls). They must not collapse
    // into one target container, which would drop the second's metadata.
    const secondMeal = {
      ...ORIGINAL_MEAL,
      id: 'orig-meal-2',
      quantity: 2,
      notes: 'extra fruit',
    };
    vi.mocked(foodEntryMealRepository.getFoodEntryMealById).mockImplementation(
      (id: string) =>
        Promise.resolve(id === 'orig-meal-2' ? secondMeal : ORIGINAL_MEAL)
    );
    vi.mocked(foodRepository.getFoodEntriesByDateAndMealType).mockResolvedValue(
      [
        GROUPED_ENTRY,
        {
          ...GROUPED_ENTRY,
          id: 'oatmeal-2',
          food_id: 'food-berry',
          food_entry_meal_id: 'orig-meal-2',
        },
      ]
    );
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDate
    ).mockResolvedValue([]);
    vi.mocked(
      foodEntryMealRepository.createFoodEntryMealWithClient
    ).mockImplementation(async (_client, payload) => ({
      ...payload,
      id: `created-${payload.quantity}`,
    }));
    await copyFoodEntries(
      'user-1',
      'user-1',
      '2026-11-13',
      'Breakfast',
      '2026-11-14',
      'Breakfast'
    );
    // Both containers are created, not merged: the second is not matched
    // against the first, so it gets its own container.
    expect(
      foodEntryMealRepository.createFoodEntryMealWithClient
    ).toHaveBeenCalledTimes(2);
    expect(
      foodEntryMealRepository.createFoodEntryMealWithClient
    ).toHaveBeenCalledWith(
      client,
      expect.objectContaining({ quantity: 2, notes: 'extra fruit' }),
      'user-1',
      'created-1'
    );
  });
});
