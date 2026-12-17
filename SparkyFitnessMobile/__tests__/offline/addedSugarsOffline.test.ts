import { foodFromWaiting } from '../../src/offline/foodCreateHandOver';
import { previewFromQueuedFoodCreate } from '../../src/offline/foodEntryPreview';
import { displayFromPatch } from '../../src/offline/foodEntryUpdateHandOver';
import type { FoodCreatePayload } from '../../src/offline/foodCreateHandOver';
import type { OutboxRow } from '../../src/offline/types';

jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));
jest.mock('../../src/services/storage', () => ({
  getActiveServerConfigId: jest.fn(async () => 's1'),
}));

const food = (added_sugars: number | null) =>
  ({
    name: 'Granola',
    serving_size: 40,
    serving_unit: 'g',
    calories: 180,
    added_sugars,
  }) as FoodCreatePayload['food'];

const createRow = (added_sugars: number | null) =>
  ({
    entityId: 'entry-1',
    payload: {
      food: food(added_sugars),
      foodClientId: 'food-1',
      entry: {
        meal_type_id: 'meal-1',
        quantity: 1,
        unit: 'g',
        entry_date: '2026-12-04',
      },
    },
  }) as unknown as OutboxRow;

describe.each([
  [6, 6],
  [null, null],
])('added sugars of %p while queued offline', (value, expected) => {
  it('stays on the waiting food', () => {
    expect(
      foodFromWaiting('food-1', food(value)).default_variant?.added_sugars
    ).toBe(expected);
  });

  it('stays on the Diary preview of a new food', () => {
    expect(previewFromQueuedFoodCreate(createRow(value))?.added_sugars).toBe(
      expected
    );
  });

  it('stays on the display of a queued entry change', () => {
    expect(displayFromPatch({ added_sugars: value }).added_sugars).toBe(
      expected
    );
  });
});
