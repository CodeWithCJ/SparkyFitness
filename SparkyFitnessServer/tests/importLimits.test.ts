import { describe, expect, it } from 'vitest';
import {
  batchFoodDiaryImportRows,
  foodDiaryImportMealKey,
} from '@workspace/shared';

const row = (date: string, meal_name?: string, meal_type = 'lunch') => ({
  date,
  meal_type,
  meal_name,
});

describe('foodDiaryImportMealKey', () => {
  it('groups by day, meal type and meal name, ignoring case and spaces', () => {
    expect(foodDiaryImportMealKey(row('2026-01-01', ' Pasta '))).toBe(
      foodDiaryImportMealKey(row('2026-01-01', 'pasta'))
    );
    expect(foodDiaryImportMealKey(row('2026-01-01', 'Pasta'))).not.toBe(
      foodDiaryImportMealKey(row('2026-01-02', 'Pasta'))
    );
  });

  it('has no key for a row without a meal name', () => {
    expect(foodDiaryImportMealKey(row('2026-01-01'))).toBeNull();
    expect(foodDiaryImportMealKey(row('2026-01-01', '   '))).toBeNull();
  });
});

describe('batchFoodDiaryImportRows', () => {
  it('sends everything in one batch when it fits', () => {
    const rows = [row('2026-01-01'), row('2026-01-01', 'Pasta')];
    expect(batchFoodDiaryImportRows(rows, 5)).toEqual([[0, 1]]);
  });

  it('splits at the limit and covers every row once, in order', () => {
    const rows = Array.from({ length: 7 }, () => row('2026-01-01'));
    const batches = batchFoodDiaryImportRows(rows, 3);
    expect(batches).toEqual([[0, 1, 2], [3, 4, 5], [6]]);
  });

  it('never splits one meal across two batches, even when its rows are apart', () => {
    const rows = [
      row('2026-01-01', 'Pasta'),
      row('2026-01-01'),
      row('2026-01-01'),
      row('2026-01-01', 'pasta'),
      row('2026-01-01'),
    ];
    const batches = batchFoodDiaryImportRows(rows, 3);
    const batchOf = (index: number) =>
      batches.findIndex((batch) => batch.includes(index));
    expect(batchOf(0)).toBe(batchOf(3));
    expect(batches.flat().sort()).toEqual([0, 1, 2, 3, 4]);
    for (const batch of batches) expect(batch.length).toBeLessThanOrEqual(3);
  });
});
