import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import { copyReviewedFoodEntriesFromUser } from '../models/foodEntry.js';
import { foodEntryCopyFingerprint } from '@workspace/shared';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

const reviewedRow = {
  id: '33333333-3333-4333-8333-333333333333',
  meal_type_id: 'source-lunch-id',
  quantity: 150,
  food_entry_meal_id: null,
};

const input = {
  targetUserId: 'actor-a',
  actingUserId: 'actor-a',
  sourceUserId: 'source-b',
  sourceDate: '2026-08-23',
  sourceMealTypeId: 'source-lunch-id',
  targetDate: '2026-08-24',
  targetMealTypeId: 'target-lunch-id',
  reviewedEntries: [
    {
      entryId: reviewedRow.id,
      sourceFingerprint: foodEntryCopyFingerprint(reviewedRow),
    },
  ],
};

describe('copyReviewedFoodEntriesFromUser repository transaction', () => {
  const query = vi.fn();
  const release = vi.fn();

  beforeEach(() => {
    query.mockReset();
    release.mockReset();
    vi.mocked(getClient).mockReset();
    vi.mocked(getClient).mockResolvedValue({ query, release });
  });

  it('preserves the original conflict and discards the client when rollback fails', async () => {
    const serializationFailure = Object.assign(
      new Error('serialization failure'),
      { code: '40001' }
    );
    const rollbackFailure = new Error('rollback failure');

    query.mockImplementation(async (sql) => {
      // The template lookup before BEGIN finds no saved meals here.
      if (sql.includes('SELECT DISTINCT fem.meal_template_id'))
        return { rows: [] };
      if (sql === 'BEGIN ISOLATION LEVEL SERIALIZABLE') return { rows: [] };
      if (sql === 'ROLLBACK') throw rollbackFailure;
      throw serializationFailure;
    });

    await expect(copyReviewedFoodEntriesFromUser(input)).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(release).toHaveBeenCalledWith(rollbackFailure);
  });

  it('preserves an ordinary original error and discards the client when rollback fails', async () => {
    const originalFailure = new Error('insert failure');
    const rollbackFailure = new Error('rollback failure');

    query.mockImplementation(async (sql) => {
      // The template lookup before BEGIN finds no saved meals here.
      if (sql.includes('SELECT DISTINCT fem.meal_template_id'))
        return { rows: [] };
      if (sql === 'BEGIN ISOLATION LEVEL SERIALIZABLE') return { rows: [] };
      if (sql === 'ROLLBACK') throw rollbackFailure;
      throw originalFailure;
    });

    await expect(copyReviewedFoodEntriesFromUser(input)).rejects.toBe(
      originalFailure
    );
    expect(release).toHaveBeenCalledWith(rollbackFailure);
  });

  it.each([
    [
      'added',
      [
        reviewedRow,
        { ...reviewedRow, id: '44444444-4444-4444-8444-444444444444' },
      ],
    ],
    ['removed', []],
    ['quantity-changed', [{ ...reviewedRow, quantity: 175 }]],
  ])(
    'rolls back before any food-entry or meal-container insert when the source is %s after review',
    async (_change, sourceRows) => {
      query
        // The template lookup before BEGIN, then BEGIN.
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: sourceRows,
        });

      await expect(
        copyReviewedFoodEntriesFromUser(input)
      ).rejects.toMatchObject({ statusCode: 409 });

      const executedSql = query.mock.calls.map(([sql]) => String(sql));
      expect(executedSql).toEqual(
        expect.arrayContaining([
          'BEGIN ISOLATION LEVEL SERIALIZABLE',
          'ROLLBACK',
        ])
      );
      expect(
        executedSql.some((sql) => /^\s*INSERT INTO food_entries/i.test(sql))
      ).toBe(false);
      expect(
        executedSql.some((sql) => /^\s*INSERT INTO food_entry_meals/i.test(sql))
      ).toBe(false);
      expect(release).toHaveBeenCalledOnce();
    }
  );

  it.each([
    [
      'unlinked rows despite an unrelated unlinked target row',
      null,
      null,
      [{ food_id: null, variant_id: null }],
    ],
    ['rows with the same food and variant', 'food-1', 'variant-1', []],
  ])(
    'copies every reviewed standalone row when the source contains repeated %s',
    async (_case, foodId, variantId, existingTargetRows) => {
      const secondRow = {
        ...reviewedRow,
        id: '44444444-4444-4444-8444-444444444444',
        food_id: foodId,
        variant_id: variantId,
      };
      const firstRow = {
        ...reviewedRow,
        food_id: foodId,
        variant_id: variantId,
      };
      const repeatedInput = {
        ...input,
        reviewedEntries: [firstRow, secondRow].map((row) => ({
          entryId: row.id,
          sourceFingerprint: foodEntryCopyFingerprint(row),
        })),
      };

      query
        // The template lookup before BEGIN, then BEGIN.
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [firstRow, secondRow] })
        .mockResolvedValueOnce({ rows: [{ id: input.targetMealTypeId }] })
        .mockResolvedValueOnce({ rows: existingTargetRows })
        .mockResolvedValueOnce({ rows: [{ id: 'copy-1' }] })
        .mockResolvedValueOnce({ rows: [{ id: 'copy-2' }] })
        .mockResolvedValueOnce({ rows: [] });

      await expect(
        copyReviewedFoodEntriesFromUser(repeatedInput)
      ).resolves.toEqual([{ id: 'copy-1' }, { id: 'copy-2' }]);

      const insertCalls = query.mock.calls.filter(([sql]) =>
        /^\s*INSERT INTO food_entries/i.test(String(sql))
      );
      expect(String(query.mock.calls[2][0])).toContain('fe.meal_type_id');
      expect(insertCalls).toHaveLength(2);
      expect(query).toHaveBeenLastCalledWith('COMMIT');
      expect(release).toHaveBeenCalledOnce();
    }
  );
});
