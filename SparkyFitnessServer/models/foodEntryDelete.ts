import { isDeepStrictEqual } from 'node:util';
import type { DeleteDiaryEntriesBody } from '@workspace/shared';
import { DiarySelectionChangedError } from '../utils/errors.js';
import { withTransaction } from '../db/clientScope.js';
import {
  lockWaterAggregates,
  recomputeWaterAggregate,
} from './measurementRepository.js';

function requireSelection(matches: boolean) {
  if (!matches) throw new DiarySelectionChangedError();
}

export async function deleteDiaryEntries(
  userId: string,
  actorId: string,
  { sourceDate, foodEntryIds, loggedMealIds }: DeleteDiaryEntriesBody
): Promise<void> {
  await withTransaction(
    { targetUserId: userId, actorUserId: actorId },
    async (client) => {
      // Lock parents first, as meal edits do. No new ingredient can join a
      // selected meal between the date check and the cascading delete.
      if (loggedMealIds.length) {
        const meals = await client.query(
          `SELECT id FROM food_entry_meals
         WHERE user_id = $1 AND entry_date = $2 AND id = ANY($3::uuid[])
         ORDER BY id FOR UPDATE`,
          [userId, sourceDate, loggedMealIds]
        );
        requireSelection(meals.rowCount === loggedMealIds.length);
      }

      const { rows: foods } = await client.query<{
        id: string;
        standalone: boolean;
        onSourceDay: boolean;
      }>(
        `SELECT id, food_entry_meal_id IS NULL AS standalone,
              entry_date = $4::date AS "onSourceDay"
       FROM food_entries
       WHERE user_id = $1 AND (
         (id = ANY($2::uuid[]) AND food_entry_meal_id IS NULL)
         OR food_entry_meal_id = ANY($3::uuid[])
       )
       ORDER BY id FOR UPDATE`,
        [userId, foodEntryIds, loggedMealIds, sourceDate]
      );
      requireSelection(
        foods.filter((food) => food.standalone).length ===
          foodEntryIds.length && foods.every((food) => food.onSourceDay)
      );

      // Deleting a food or meal cascades to its drinks. As in hydration
      // sync, lock the daily totals before locking any ledger rows. Recheck
      // their keys under lock in case a concurrent edit moved a drink.
      const linkedDrinks = `SELECT id, entry_date::text AS "entryDate", source
         FROM water_intake_entries
         WHERE user_id = $1 AND (food_entry_id = ANY($2::uuid[])
           OR food_entry_meal_id = ANY($3::uuid[]))
         ORDER BY id`;
      const params = [userId, foods.map((food) => food.id), loggedMealIds];
      const { rows: drinks } = await client.query<{
        id: string;
        entryDate: string;
        source: string;
      }>(linkedDrinks, params);
      const totals = new Map(
        drinks.map((drink) => [`${drink.entryDate}/${drink.source}`, drink])
      );
      if (drinks.length) {
        await lockWaterAggregates(client, userId, [...totals.values()]);
        const locked = await client.query(`${linkedDrinks} FOR UPDATE`, params);
        requireSelection(isDeepStrictEqual(drinks, locked.rows));
      }

      if (foodEntryIds.length) {
        const removed = await client.query(
          `DELETE FROM food_entries
         WHERE user_id = $1 AND id = ANY($2::uuid[]) AND food_entry_meal_id IS NULL`,
          [userId, foodEntryIds]
        );
        requireSelection(removed.rowCount === foodEntryIds.length);
      }
      if (loggedMealIds.length) {
        const removed = await client.query(
          'DELETE FROM food_entry_meals WHERE user_id = $1 AND id = ANY($2::uuid[])',
          [userId, loggedMealIds]
        );
        requireSelection(removed.rowCount === loggedMealIds.length);
      }
      for (const { entryDate, source } of totals.values()) {
        await recomputeWaterAggregate(
          client,
          userId,
          actorId,
          entryDate,
          source
        );
      }
    }
  );
}
