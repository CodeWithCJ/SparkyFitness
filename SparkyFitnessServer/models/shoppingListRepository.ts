import type { PoolClient } from 'pg';
import {
  SHOPPING_LIST_LIMITS,
  planShoppingListAdd,
  type NewShoppingListItem,
  type ShoppingListItem,
  type ShoppingListLine,
  type UpdateShoppingListItemBody,
} from '@workspace/shared';
import { getClient } from '../db/poolManager.js';

/** Thrown when an add would take the list past SHOPPING_LIST_LIMITS.maxItems. */
export class ShoppingListFullError extends Error {}

/** Thrown when merging lines would pass SHOPPING_LIST_LIMITS.maxQuantity. */
export class ShoppingListQuantityError extends Error {}

const SELECT = `SELECT s.id, s.name, s.quantity, s.unit, s.checked, s.food_id,
    s.meal_id, m.name AS meal_name, s.created_at
  FROM shopping_list_items s
  LEFT JOIN meals m ON m.id = s.meal_id`;

// Unticked first, then in the order they were added.
const ORDER = 'ORDER BY s.checked, s.created_at, s.id';

const isNull = (value: unknown) => value === null || value === undefined;
const textOrNull = (value: unknown) => (isNull(value) ? null : String(value));
const numberOrNull = (value: unknown) => (isNull(value) ? null : Number(value));

function mapRow(row: Record<string, unknown>): ShoppingListItem {
  return {
    id: String(row.id),
    name: String(row.name),
    quantity: numberOrNull(row.quantity),
    unit: textOrNull(row.unit),
    checked: row.checked === true,
    food_id: textOrNull(row.food_id),
    meal_id: textOrNull(row.meal_id),
    meal_name: textOrNull(row.meal_name),
    created_at: new Date(row.created_at as string).toISOString(),
  };
}

async function listWith(
  client: PoolClient,
  userId: string
): Promise<ShoppingListItem[]> {
  const result = await client.query(`${SELECT} WHERE s.user_id = $1 ${ORDER}`, [
    userId,
  ]);
  return result.rows.map(mapRow);
}

export async function listShoppingItems(
  userId: string,
  authenticatedUserId?: string
): Promise<ShoppingListItem[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    return await listWith(client, userId);
  } finally {
    client.release();
  }
}

/**
 * Adds lines, merging each into an unticked line for the same food or name in
 * the same unit, in one transaction with the person's lines locked, so two
 * adds at once cannot both insert the same line.
 */
export async function addShoppingItems(
  userId: string,
  items: readonly NewShoppingListItem[],
  authenticatedUserId?: string
): Promise<ShoppingListItem[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
    // Row locks cannot guard an empty list, so take a per-person lock first.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `shopping_list:${userId}`,
    ]);
    const existing = await client.query(
      `SELECT id, name, quantity, unit, checked, food_id
         FROM shopping_list_items WHERE user_id = $1
         ORDER BY created_at, id FOR UPDATE`,
      [userId]
    );
    const lines: ShoppingListLine[] = existing.rows.map(
      (row: Record<string, unknown>) => ({
        id: String(row.id),
        name: String(row.name),
        quantity: numberOrNull(row.quantity),
        unit: textOrNull(row.unit),
        checked: row.checked === true,
        food_id: textOrNull(row.food_id),
      })
    );
    // A food or recipe id only counts when the person can see it (row level
    // security answers for the connection), so an id cannot be probed.
    const lower = (id: string | null | undefined) => id?.toLowerCase() ?? '';
    const distinct = (ids: (string | null | undefined)[]) =>
      [...new Set(ids.map(lower))].filter(Boolean);
    const foodIds = distinct(items.map((i) => i.food_id));
    const mealIds = distinct(items.map((i) => i.meal_id));
    const visible = async (table: 'foods' | 'meals', ids: unknown[]) => {
      if (ids.length === 0) return new Set<string>();
      const sql = `SELECT id FROM ${table} WHERE id = ANY($1)`;
      const found = await client.query(sql, [ids]);
      return new Set<string>(
        found.rows.map((row: { id: string }) => String(row.id))
      );
    };
    const [seenFoods, seenMeals] = await Promise.all([
      visible('foods', foodIds),
      visible('meals', mealIds),
    ]);
    const seenOnly = (id: string | null | undefined, seen: Set<string>) =>
      seen.has(lower(id)) ? lower(id) : null;
    const plan = planShoppingListAdd(
      lines,
      items.map((item) => ({
        ...item,
        food_id: seenOnly(item.food_id, seenFoods),
        meal_id: seenOnly(item.meal_id, seenMeals),
      }))
    );
    if (lines.length + plan.inserts.length > SHOPPING_LIST_LIMITS.maxItems) {
      throw new ShoppingListFullError('The shopping list is full.');
    }
    const tooLarge = (quantity: number | null | undefined) =>
      typeof quantity === 'number' &&
      quantity > SHOPPING_LIST_LIMITS.maxQuantity;
    if (
      plan.updates.some((u) => tooLarge(u.quantity)) ||
      plan.inserts.some((i) => tooLarge(i.quantity))
    ) {
      throw new ShoppingListQuantityError('That amount is too large.');
    }
    for (const update of plan.updates) {
      await client.query(
        `UPDATE shopping_list_items SET quantity = $2, updated_at = now()
          WHERE id = $1 AND user_id = $3`,
        [update.id, update.quantity, userId]
      );
    }
    for (const item of plan.inserts) {
      await client.query(
        `INSERT INTO shopping_list_items
           (user_id, name, quantity, unit, food_id, meal_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          userId,
          item.name,
          item.quantity ?? null,
          item.unit ?? null,
          item.food_id ?? null,
          item.meal_id ?? null,
        ]
      );
    }
    const list = await listWith(client, userId);
    await client.query('COMMIT');
    return list;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Changes the fields sent; null clears an amount or unit. Null when not found. */
export async function updateShoppingItem(
  userId: string,
  itemId: string,
  body: UpdateShoppingListItemBody,
  authenticatedUserId?: string
): Promise<ShoppingListItem | null> {
  const has = (key: keyof UpdateShoppingListItemBody) =>
    Object.prototype.hasOwnProperty.call(body, key);
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `UPDATE shopping_list_items SET
         name = COALESCE($3, name),
         quantity = CASE WHEN $4::boolean THEN $5::numeric ELSE quantity END,
         unit = CASE WHEN $6::boolean THEN $7::text ELSE unit END,
         checked = COALESCE($8, checked),
         updated_at = now()
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
      [
        itemId,
        userId,
        body.name ?? null,
        has('quantity'),
        body.quantity ?? null,
        has('unit'),
        body.unit ?? null,
        body.checked ?? null,
      ]
    );
    if (result.rowCount === 0) return null;
    const row = await client.query(`${SELECT} WHERE s.id = $1`, [itemId]);
    return row.rows[0] ? mapRow(row.rows[0]) : null;
  } finally {
    client.release();
  }
}

/** Deletes one line; false when it was not there. */
export async function deleteShoppingItem(
  userId: string,
  itemId: string,
  authenticatedUserId?: string
): Promise<boolean> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      'DELETE FROM shopping_list_items WHERE id = $1 AND user_id = $2',
      [itemId, userId]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}

/** Clears the ticked lines, or every line; returns how many went. */
export async function clearShoppingItems(
  userId: string,
  which: 'checked' | 'all',
  authenticatedUserId?: string
): Promise<number> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `DELETE FROM shopping_list_items WHERE user_id = $1${
        which === 'checked' ? ' AND checked' : ''
      }`,
      [userId]
    );
    return result.rowCount ?? 0;
  } finally {
    client.release();
  }
}
