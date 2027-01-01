import type { PoolClient } from 'pg';
import type {
  CreateMealPlannerEntryBody,
  MealPlannerEntryKind,
  RepeatingPlanLine,
  UpdateMealPlannerEntryBody,
} from '@workspace/shared';
import type { TransactionClient } from '../db/clientScope.js';
import { getClient } from '../db/poolManager.js';

/**
 * Dated planner lines in meal_plans. The table also holds lines of an old
 * weekly template feature (`is_template`), which the planner leaves alone.
 */

/** A planner line as stored, with the name of its meal or food. */
export interface PlannerRow {
  id: string;
  plan_date: string;
  meal_type_id: string;
  kind: MealPlannerEntryKind;
  meal_id: string | null;
  food_id: string | null;
  variant_id: string | null;
  quantity: number | null;
  unit: string | null;
  note: string | null;
  name: string | null;
  logged_food_entry_id: string | null;
  logged_food_entry_meal_id: string | null;
}

const isNull = (value: unknown) => value === null || value === undefined;
const textOrNull = (value: unknown) => (isNull(value) ? null : String(value));
const numberOrNull = (value: unknown) => (isNull(value) ? null : Number(value));

const SELECT = `SELECT mp.id, to_char(mp.plan_date, 'YYYY-MM-DD') AS plan_day,
    mp.meal_type_id, mp.meal_id, mp.food_id, mp.variant_id, mp.quantity,
    mp.unit, mp.note, mp.logged_food_entry_id, mp.logged_food_entry_meal_id,
    COALESCE(m.name, f.name) AS target_name
  FROM meal_plans mp
  LEFT JOIN meals m ON m.id = mp.meal_id
  LEFT JOIN foods f ON f.id = mp.food_id`;

const PLANNER_ROWS = 'mp.is_template IS NOT TRUE';

function mapRow(row: Record<string, unknown>): PlannerRow {
  const kind: MealPlannerEntryKind = !isNull(row.meal_id)
    ? 'meal'
    : !isNull(row.food_id)
      ? 'food'
      : 'note';
  return {
    id: String(row.id),
    plan_date: String(row.plan_day),
    meal_type_id: String(row.meal_type_id),
    kind,
    meal_id: textOrNull(row.meal_id),
    food_id: textOrNull(row.food_id),
    variant_id: textOrNull(row.variant_id),
    quantity: numberOrNull(row.quantity),
    unit: textOrNull(row.unit),
    note: textOrNull(row.note),
    name: textOrNull(row.target_name),
    logged_food_entry_id: textOrNull(row.logged_food_entry_id),
    logged_food_entry_meal_id: textOrNull(row.logged_food_entry_meal_id),
  };
}

async function withClient<T>(
  userId: string,
  actorId: string | undefined,
  run: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getClient(userId, actorId);
  try {
    return await run(client);
  } finally {
    client.release();
  }
}

export function listPlannerRows(
  userId: string,
  start: string,
  end: string,
  actorId?: string
): Promise<PlannerRow[]> {
  return withClient(userId, actorId, async (client) => {
    const result = await client.query(
      `${SELECT} WHERE mp.user_id = $1 AND ${PLANNER_ROWS}
         AND mp.plan_date BETWEEN $2::date AND $3::date
       ORDER BY mp.plan_date, mp.created_at, mp.id`,
      [userId, start, end]
    );
    return result.rows.map(mapRow);
  });
}

export function getPlannerRow(
  userId: string,
  id: string,
  actorId?: string
): Promise<PlannerRow | null> {
  return withClient(userId, actorId, async (client) => {
    const result = await client.query(
      `${SELECT} WHERE mp.id = $1 AND mp.user_id = $2 AND ${PLANNER_ROWS}`,
      [id, userId]
    );
    return result.rows[0] ? mapRow(result.rows[0]) : null;
  });
}

/** Inserts lines in one transaction; returns their ids in order. */
export function insertPlannerRows(
  userId: string,
  lines: readonly CreateMealPlannerEntryBody[],
  actorId?: string
): Promise<string[]> {
  return withClient(userId, actorId, async (client) => {
    const ids: string[] = [];
    await client.query('BEGIN');
    try {
      for (const line of lines) {
        const result = await client.query(
          `INSERT INTO meal_plans
             (user_id, plan_date, meal_type_id, meal_id, food_id, variant_id,
              quantity, unit, note, is_template)
           VALUES ($1, $2::date, $3, $4, $5, $6, $7, $8, $9, false)
           RETURNING id`,
          [
            userId,
            line.plan_date,
            line.meal_type_id,
            line.kind === 'meal' ? line.meal_id : null,
            line.kind === 'food' ? line.food_id : null,
            line.kind === 'food' ? line.variant_id : null,
            line.kind === 'note' ? null : (line.quantity ?? null),
            line.kind === 'note' ? null : (line.unit ?? null),
            line.kind === 'note' ? line.note : null,
          ]
        );
        ids.push(String(result.rows[0].id));
      }
      await client.query('COMMIT');
      return ids;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  });
}

/**
 * Changes the fields sent; false when the line was not there. `unit` fills
 * a planned meal's unit when its first amount is set (one serving before).
 */
export function updatePlannerRow(
  userId: string,
  id: string,
  body: UpdateMealPlannerEntryBody & { unit?: string },
  actorId?: string
): Promise<boolean> {
  return withClient(userId, actorId, async (client) => {
    const result = await client.query(
      `UPDATE meal_plans SET
         plan_date = COALESCE($3::date, plan_date),
         meal_type_id = COALESCE($4, meal_type_id),
         quantity = CASE WHEN note IS NULL THEN COALESCE($5, quantity)
                         ELSE quantity END,
         unit = CASE WHEN note IS NULL AND $5::numeric IS NOT NULL
                     THEN COALESCE(unit, $6) ELSE unit END,
         note = CASE WHEN note IS NOT NULL THEN COALESCE($7, note)
                     ELSE note END,
         updated_at = now()
       WHERE id = $1 AND user_id = $2 AND is_template IS NOT TRUE`,
      [
        id,
        userId,
        body.plan_date ?? null,
        body.meal_type_id ?? null,
        body.quantity ?? null,
        body.unit ?? null,
        body.note ?? null,
      ]
    );
    return (result.rowCount ?? 0) > 0;
  });
}

export function deletePlannerRow(
  userId: string,
  id: string,
  actorId?: string
): Promise<boolean> {
  return withClient(userId, actorId, async (client) => {
    const result = await client.query(
      `DELETE FROM meal_plans
        WHERE id = $1 AND user_id = $2 AND is_template IS NOT TRUE`,
      [id, userId]
    );
    return (result.rowCount ?? 0) > 0;
  });
}

/** Reads a line and locks it until the transaction ends; null when gone. */
export async function lockPlannerLine(
  client: TransactionClient,
  userId: string,
  id: string
): Promise<PlannerRow | null> {
  if (client.getTransactionStatus() !== 'T') {
    throw new Error('Locking a planner line requires an active transaction');
  }
  const result = await client.query(
    `${SELECT} WHERE mp.id = $1 AND mp.user_id = $2 AND ${PLANNER_ROWS}
     FOR UPDATE OF mp`,
    [id, userId]
  );
  return result.rows[0] ? mapRow(result.rows[0]) : null;
}

/**
 * Points a line at the diary entry it was logged as. The caller holds the
 * line's lock (`lockPlannerLine`) and has checked it is unlogged.
 */
export async function linkPlannerLine(
  client: TransactionClient,
  userId: string,
  id: string,
  logged: { foodEntryId?: string; foodEntryMealId?: string }
): Promise<void> {
  const result = await client.query(
    `UPDATE meal_plans SET
       logged_food_entry_id = $3, logged_food_entry_meal_id = $4,
       updated_at = now()
     WHERE id = $1 AND user_id = $2
       AND logged_food_entry_id IS NULL AND logged_food_entry_meal_id IS NULL`,
    [id, userId, logged.foodEntryId ?? null, logged.foodEntryMealId ?? null]
  );
  if (result.rowCount !== 1) {
    throw new Error('The planned line could not be linked to its diary entry.');
  }
}

/** A diary entry the older day logger may have written for a line. */
export interface OlderLoggerEntry {
  id: string;
  food_id: string | null;
  variant_id: string | null;
  quantity: number;
  unit: string | null;
}

/**
 * Diary entries on a line's date and meal type that only the older day logger
 * can have written: it stored loose entries with no creator, which every other
 * diary path records (or a source, template or logged meal). Entries already
 * linked to a line are left out. Locked, so two lines cannot claim the same
 * one; the links are read after the locks are held for the same reason.
 */
export async function findOlderLoggerEntries(
  client: TransactionClient,
  userId: string,
  lineId: string
): Promise<OlderLoggerEntry[]> {
  const candidates = await client.query(
    `SELECT fe.id, fe.food_id, fe.variant_id, fe.quantity, fe.unit
       FROM food_entries fe
       JOIN meal_plans mp ON mp.id = $2 AND mp.user_id = fe.user_id
      WHERE fe.user_id = $1
        AND fe.entry_date = mp.plan_date
        AND fe.meal_type_id = mp.meal_type_id
        AND fe.created_at >= mp.created_at
        AND fe.created_by_user_id IS NULL
        AND fe.food_entry_meal_id IS NULL
        AND fe.meal_plan_template_id IS NULL
        AND fe.source IS NULL
        AND fe.client_id IS NULL
      ORDER BY fe.created_at, fe.id
      FOR UPDATE OF fe`,
    [userId, lineId]
  );
  if (candidates.rows.length === 0) return [];
  const linked = await client.query<{ id: string }>(
    `SELECT logged_food_entry_id AS id FROM meal_plans
      WHERE logged_food_entry_id = ANY($1::uuid[])`,
    [candidates.rows.map((row) => row.id)]
  );
  const taken = new Set(linked.rows.map((row) => row.id));
  return candidates.rows
    .filter((row) => !taken.has(String(row.id)))
    .map((row) => ({
      id: String(row.id),
      food_id: textOrNull(row.food_id),
      variant_id: textOrNull(row.variant_id),
      quantity: Number(row.quantity),
      unit: textOrNull(row.unit),
    }));
}

/**
 * Whether the planner already logged a line on a date (its link is set, and it
 * logs on the planned date). Logging the same line to a different date is not
 * a duplicate.
 */
export function plannerLineLoggedOn(
  userId: string,
  id: string,
  date: string,
  actorId?: string
): Promise<boolean> {
  return withClient(userId, actorId, async (client) => {
    const result = await client.query(
      `SELECT 1 FROM meal_plans
         WHERE id = $1 AND user_id = $2
           AND plan_date = $3::date
           AND (logged_food_entry_id IS NOT NULL
                OR logged_food_entry_meal_id IS NOT NULL)
         LIMIT 1`,
      [id, userId, date]
    );
    return (result.rowCount ?? 0) > 0;
  });
}

/**
 * The dates an active repeating plan already writes to the diary: from its
 * start date to its end date (open-ended when it has none). Null when the
 * plan is not active or not this person's.
 */
export function getActivePlanCoverage(
  userId: string,
  templateId: string,
  actorId?: string
): Promise<{ start: string; end: string | null } | null> {
  return withClient(userId, actorId, async (client) => {
    const result = await client.query(
      `SELECT to_char(start_date, 'YYYY-MM-DD') AS start,
              to_char(end_date, 'YYYY-MM-DD') AS "end"
         FROM meal_plan_templates
        WHERE id = $1 AND user_id = $2 AND is_active = TRUE`,
      [templateId, userId]
    );
    const row = result.rows[0];
    if (!row) return null;
    return { start: String(row.start), end: textOrNull(row.end) };
  });
}

/**
 * A repeating plan's weekday lines, or null when the plan is not this
 * person's.
 */
export function getRepeatingPlanLines(
  userId: string,
  templateId: string,
  actorId?: string
): Promise<RepeatingPlanLine[] | null> {
  return withClient(userId, actorId, async (client) => {
    const plan = await client.query(
      'SELECT id FROM meal_plan_templates WHERE id = $1 AND user_id = $2',
      [templateId, userId]
    );
    if (plan.rowCount === 0) return null;
    const result = await client.query(
      `SELECT day_of_week, meal_type_id, item_type, meal_id, food_id,
              variant_id, quantity, unit
         FROM meal_plan_template_assignments
        WHERE template_id = $1
        ORDER BY day_of_week`,
      [templateId]
    );
    return result.rows.map(
      (row: Record<string, unknown>): RepeatingPlanLine => ({
        day_of_week: Number(row.day_of_week),
        meal_type_id: String(row.meal_type_id),
        item_type: row.item_type === 'food' ? 'food' : 'meal',
        meal_id: textOrNull(row.meal_id),
        food_id: textOrNull(row.food_id),
        variant_id: textOrNull(row.variant_id),
        quantity: numberOrNull(row.quantity),
        unit: textOrNull(row.unit),
      })
    );
  });
}
