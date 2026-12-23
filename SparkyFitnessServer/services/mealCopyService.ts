import { createHash } from 'node:crypto';
import {
  clockInZone,
  isValidTimeZone,
  type MealCopyRequest,
  type MealCopyResponse,
} from '@workspace/shared';
import mealTypes from '../models/mealType.js';
import {
  claimMealCopy,
  finishMealCopy,
  lockMealDestination,
  readMealCopySource,
} from '../models/mealCopyRepository.js';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import foodRepository from '../models/foodRepository.js';
import meals from '../models/foodEntryMealRepository.js';
import type {
  MealCopySource,
  MealDestination,
} from '../models/mealCopyRepository.js';
import type { FoodEntryInput } from '../types/nutrition.js';
import { copiedVariantId } from '../utils/foodEntrySnapshot.js';
import { sanitizeCustomNutrients } from '../utils/foodUtils.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

export async function mealCopyTime(
  authenticatedUserId: string,
  useCurrentTime: boolean,
  copyTimezone?: string
) {
  // Resolve the clock once before checking out the transaction client.
  // A copy waiting on the destination lock keeps the requested minute.
  let copyTime: string | undefined;
  if (useCurrentTime) {
    // Mobile Diary dates follow the device clock. Web uses the owner’s zone.
    const zone =
      typeof copyTimezone === 'string' && isValidTimeZone(copyTimezone)
        ? copyTimezone
        : await loadUserTimezone(authenticatedUserId);
    copyTime = `${clockInZone(zone)}:00`;
  }
  return copyTime;
}

export async function inMealCopyTransaction<T>(
  owner: string,
  actor: string,
  run: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getClient(owner, actor);
  let discard = false;
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Never return a connection with unknown transaction state to the pool.
      discard = true;
    }
    throw error;
  } finally {
    if (discard) client.release(true);
    else client.release();
  }
}

type TargetMeal = {
  id: string;
  name: string;
  entry_time: string | null;
  meal_type_id: string;
};

// Legacy requests have no operation ID. Match each occurrence separately, in
// creation order, so two same-name shakes never share a destination group.
function groupMatcher(
  client: PoolClient,
  owner: string,
  destination: MealDestination
) {
  const { targetDate, targetMealTypeId } = destination;
  let targets: TargetMeal[] | undefined;
  const occurrences = new Map<string, number>();
  return async (name: string, time: string | null) => {
    const groups: TargetMeal[] =
      targets ??
      (await meals.getFoodEntryMealsByDate(owner, targetDate, client));
    targets = groups;
    const normalized = name.trim().toLowerCase();
    const key = JSON.stringify([normalized, time]);
    const index = occurrences.get(key) ?? 0;
    occurrences.set(key, index + 1);
    const matches = groups.filter(
      (m) =>
        m.meal_type_id === targetMealTypeId &&
        m.name.trim().toLowerCase() === normalized &&
        (m.entry_time ?? null) === time
    );
    return {
      existing: matches[index]?.id,
      previous: matches[index - 1]?.id ?? null,
      remember: (group: TargetMeal) => groups.push(group),
    };
  };
}

// The caller owns the transaction and destination locks. New operations always
// create fresh servings, even when their contents match a previous meal.
export async function writeMealCopy(
  client: PoolClient,
  authenticatedUserId: string,
  actingUserId: string,
  destination: MealDestination,
  sourceEntries: MealCopySource[],
  copyTime: string | undefined,
  mode: 'legacy' | 'fresh'
) {
  const { targetDate, targetMealTypeId } = destination;
  const match =
    mode === 'legacy'
      ? groupMatcher(client, authenticatedUserId, destination)
      : undefined;
  const insertGroup =
    mode === 'legacy'
      ? meals.createFoodEntryMealWithClient
      : meals.insertResolvedMealWithClient;
  const mealMapping = new Map<string, string>();
  let previousNewGroup: string | null = null;
  const entriesToCreate: FoodEntryInput[] = [];
  for (const entry of sourceEntries) {
    let newFoodEntryMealId = null;
    if (entry.food_entry_meal_id) {
      const sourceId = entry.food_entry_meal_id;
      newFoodEntryMealId = mealMapping.get(sourceId) ?? null;
      if (!newFoodEntryMealId) {
        const original =
          mode === 'legacy'
            ? await meals.getFoodEntryMealById(
                sourceId,
                authenticatedUserId,
                client
              )
            : entry.source_meal;
        if (!original && mode === 'fresh')
          throw new Error('Missing meal group in copy source');
        if (original) {
          const time = copyTime ?? original.entry_time ?? null;
          const candidate = await match?.(original.name, time);
          if (candidate?.existing) {
            newFoodEntryMealId = candidate.existing;
          } else {
            const created: TargetMeal = await insertGroup(
              client,
              {
                user_id: authenticatedUserId,
                meal_template_id: original.meal_template_id,
                meal_type_id: targetMealTypeId,
                entry_date: targetDate,
                entry_time: time,
                name: original.name,
                description: original.description,
                notes: original.notes ?? null,
                quantity: original.quantity,
                unit: original.unit,
                ...(mode === 'fresh' && {
                  legacy_serving_unit_math: original.legacy_serving_unit_math,
                  entry_total_servings: original.entry_total_servings,
                }),
              },
              actingUserId,
              candidate ? candidate.previous : previousNewGroup
            );
            candidate?.remember(created);
            previousNewGroup = created.id;
            newFoodEntryMealId = created.id;
          }
          mealMapping.set(sourceId, newFoodEntryMealId);
        }
      }
    }
    if (
      mode === 'legacy' &&
      (await foodRepository.getFoodEntryByDetails(
        authenticatedUserId,
        entry.food_id,
        targetMealTypeId,
        targetDate,
        entry.variant_id,
        newFoodEntryMealId,
        client
      ))
    )
      continue;
    entriesToCreate.push({
      user_id: authenticatedUserId,
      created_by_user_id: actingUserId,
      food_id: entry.food_id,
      meal_type_id: targetMealTypeId,
      food_entry_meal_id: newFoodEntryMealId, // Link the food to the new container
      quantity: Number(entry.quantity ?? 0),
      unit: entry.unit,
      entry_date: targetDate,
      entry_time: copyTime ?? entry.entry_time ?? null,
      variant_id: copiedVariantId(entry),
      meal_plan_template_id: null,
      food_name: entry.food_name,
      brand_name: entry.brand_name,
      serving_size:
        entry.serving_size === null || entry.serving_size === undefined
          ? null
          : Number(entry.serving_size),
      serving_unit: entry.serving_unit,
      calories: entry.calories,
      protein: entry.protein,
      carbs: entry.carbs,
      fat: entry.fat,
      saturated_fat: entry.saturated_fat,
      polyunsaturated_fat: entry.polyunsaturated_fat,
      monounsaturated_fat: entry.monounsaturated_fat,
      trans_fat: entry.trans_fat,
      cholesterol: entry.cholesterol,
      sodium: entry.sodium,
      potassium: entry.potassium,
      dietary_fiber: entry.dietary_fiber,
      sugars: entry.sugars,
      vitamin_a: entry.vitamin_a,
      vitamin_c: entry.vitamin_c,
      calcium: entry.calcium,
      iron: entry.iron,
      caffeine_mg: entry.caffeine_mg,
      water_ml: entry.water_ml,
      alcohol_g: entry.alcohol_g,
      added_sugars: entry.added_sugars,
      glycemic_index: entry.glycemic_index,
      custom_nutrients: sanitizeCustomNutrients(entry.custom_nutrients),
      allergens: entry.allergens ?? null,
      traces: entry.traces ?? null,
      // The note travels with the entry it describes.
      notes: entry.notes ?? null,
      // Copying a day keeps the cooked weight with its quantity (#3534).
      cooked_quantity: entry.cooked_quantity ?? null,
    });
  }
  return entriesToCreate.length
    ? foodRepository.bulkCreateFoodEntries(
        entriesToCreate,
        authenticatedUserId,
        { client }
      )
    : [];
}

// Changing the selection while reusing a key must never confirm the wrong copy.
// Ignore picker order and the actual clock minute, which can change on retry.
function fingerprint(request: MealCopyRequest) {
  const fields =
    request.kind === 'meal'
      ? [
          request.kind,
          request.sourceDate,
          request.sourceMealTypeId,
          request.targetMealTypeId,
          [...request.targetDates].sort(),
          request.useCurrentTime,
          request.useCurrentTime ? request.copyTimezone : null,
        ]
      : [
          request.kind,
          request.sourceDate,
          request.targetDate,
          request.mealTypeIds ? [...request.mealTypeIds].sort() : null,
        ];
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

export function assertMealCopyOwner(owner: string, request: MealCopyRequest) {
  // Switching profiles in another tab can change the active diary between
  // attempts. Only the authenticated context can choose the destination.
  if (request.expectedOwnerId !== owner.toLowerCase()) {
    throw Object.assign(
      new Error('The active diary changed. Switch back before retrying.'),
      { statusCode: 409, code: 'DIARY_OWNER_CHANGED' }
    );
  }
}

export async function createOrReplayMealCopy(
  owner: string,
  actor: string,
  request: MealCopyRequest
): Promise<MealCopyResponse> {
  assertMealCopyOwner(owner, request);
  const hash = fingerprint(request);
  const copyTime =
    request.kind === 'meal'
      ? await mealCopyTime(owner, request.useCurrentTime, request.copyTimezone)
      : undefined;
  return inMealCopyTransaction(owner, actor, async (client) => {
    const prior = await claimMealCopy(client, owner, request.client_id, hash);
    if (prior) {
      if (!prior.matches) {
        throw Object.assign(
          new Error('This copy ID belongs to a different request.'),
          { statusCode: 409 }
        );
      }
      return {
        copied: prior.copied,
        skippedEmpty: prior.skipped_empty,
        replayed: true,
      };
    }

    const types: { id: string }[] = await mealTypes.getAllMealTypes(
      owner,
      actor,
      client
    );
    const valid = new Set(types.map((t) => t.id));
    const selected =
      request.kind === 'meal'
        ? [request.sourceMealTypeId]
        : request.mealTypeIds;
    const sources = new Map<string, MealCopySource[]>();
    for (const row of await readMealCopySource(
      client,
      owner,
      request.sourceDate,
      selected
    )) {
      const group = sources.get(row.meal_type_id) ?? [];
      group.push(row);
      sources.set(row.meal_type_id, group);
    }

    // Both shapes have a total lock order. Several days share one target
    // meal type, and several meal types share one target day.
    const copies =
      request.kind === 'meal'
        ? [...request.targetDates].sort().map((targetDate) => ({
            source: request.sourceMealTypeId,
            targetDate,
            targetMealTypeId: request.targetMealTypeId,
          }))
        : [...(request.mealTypeIds ?? sources.keys())].sort().map((id) => ({
            source: id,
            targetDate: request.targetDate,
            targetMealTypeId: id,
          }));
    if (
      copies.some((c) => !valid.has(c.source) || !valid.has(c.targetMealTypeId))
    ) {
      throw Object.assign(new Error('Invalid meal type.'), { statusCode: 400 });
    }

    let copied = 0;
    for (const copy of copies) {
      const entries = sources.get(copy.source);
      if (!entries) continue;
      await lockMealDestination(client, owner, copy);
      await writeMealCopy(
        client,
        owner,
        actor,
        copy,
        entries,
        copyTime,
        'fresh'
      );
      copied++;
    }
    const skippedEmpty = copies.length - copied;
    await finishMealCopy(
      client,
      owner,
      request.client_id,
      copied,
      skippedEmpty
    );
    return { copied, skippedEmpty, replayed: false };
  });
}
