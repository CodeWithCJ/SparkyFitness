import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import {
  barRenames,
  renameBarTags,
  type PlateBar,
  type PlateInventoryResponse,
  type SavePlateInventoryBody,
  type SavePlateInventoryResponse,
} from '@workspace/shared';
import {
  normalizeToStringArray,
  parseJsonArrayField,
} from '../utils/exerciseJsonFields.js';

const COLUMNS = `id, user_id, weight_unit, bars, plates, collars_enabled,
  collar_weight, created_at, updated_at`;

function toIso(value: unknown): string {
  return new Date(value as string | Date).toISOString();
}

function mapRow(row: Record<string, unknown>): PlateInventoryResponse {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    weight_unit: row.weight_unit as PlateInventoryResponse['weight_unit'],
    bars: row.bars as PlateInventoryResponse['bars'],
    plates: row.plates as PlateInventoryResponse['plates'],
    collars_enabled: Boolean(row.collars_enabled),
    collar_weight: Number(row.collar_weight),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

export async function getPlateInventory(
  userId: string,
  authenticatedUserId?: string
): Promise<PlateInventoryResponse | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT ${COLUMNS} FROM plate_inventories WHERE user_id = $1`,
      [userId]
    );
    return result.rows[0] ? mapRow(result.rows[0]) : null;
  } finally {
    client.release();
  }
}

/**
 * Puts renamed bars' new names into the equipment tags of the person's own
 * exercises, so an exercise that named a bar keeps naming it. Past workout
 * entries keep their own copy of the equipment and are left as they were.
 * Returns how many exercises changed.
 */
async function renameBarTagsOnExercises(
  client: PoolClient,
  userId: string,
  renames: ReadonlyMap<string, string>
): Promise<number> {
  const result = await client.query<{ id: string; equipment: string }>(
    `SELECT id, equipment FROM exercises
      WHERE user_id = $1 AND equipment IS NOT NULL
        AND equipment <> '' AND equipment <> '[]'`,
    [userId]
  );
  const ids: string[] = [];
  const equipment: string[] = [];
  for (const row of result.rows) {
    const tags = normalizeToStringArray(
      parseJsonArrayField(row.equipment, 'bar rename')
    );
    const renamed = renameBarTags(tags, renames);
    if (!renamed) continue;
    ids.push(row.id);
    equipment.push(JSON.stringify(renamed));
  }
  if (ids.length === 0) return 0;
  await client.query(
    `UPDATE exercises AS e
        SET equipment = v.equipment, updated_at = NOW()
       FROM unnest($1::uuid[], $2::text[]) AS v(id, equipment)
      WHERE e.id = v.id AND e.user_id = $3`,
    [ids, equipment, userId]
  );
  return ids.length;
}

/**
 * Creates the person's inventory or replaces the one they have. A bar renamed
 * in the same save is renamed in the person's exercise equipment tags too.
 */
export async function savePlateInventory(
  userId: string,
  data: SavePlateInventoryBody,
  authenticatedUserId?: string
): Promise<SavePlateInventoryResponse> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
    const previous = await client.query(
      'SELECT bars FROM plate_inventories WHERE user_id = $1 FOR UPDATE',
      [userId]
    );
    const previousBars: PlateBar[] | undefined = previous.rows[0]?.bars;
    const actor = authenticatedUserId ?? userId;
    const result = await client.query(
      `INSERT INTO plate_inventories (
         user_id, weight_unit, bars, plates, collars_enabled, collar_weight,
         created_by_user_id, updated_by_user_id
       ) VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6, $7, $7)
       ON CONFLICT (user_id) DO UPDATE SET
         weight_unit = EXCLUDED.weight_unit,
         bars = EXCLUDED.bars,
         plates = EXCLUDED.plates,
         collars_enabled = EXCLUDED.collars_enabled,
         collar_weight = EXCLUDED.collar_weight,
         updated_by_user_id = EXCLUDED.updated_by_user_id,
         updated_at = NOW()
       RETURNING ${COLUMNS}`,
      [
        userId,
        data.weight_unit,
        JSON.stringify(data.bars),
        JSON.stringify(data.plates),
        data.collars_enabled,
        data.collar_weight,
        actor,
      ]
    );
    const renames = previousBars
      ? barRenames(previousBars, data.bars)
      : new Map<string, string>();
    const exercisesRenamed =
      renames.size > 0
        ? await renameBarTagsOnExercises(client, userId, renames)
        : 0;
    await client.query('COMMIT');
    return { ...mapRow(result.rows[0]), exercises_renamed: exercisesRenamed };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Removes the saved inventory; false when there was none. */
export async function deletePlateInventory(
  userId: string,
  authenticatedUserId?: string
): Promise<boolean> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      'DELETE FROM plate_inventories WHERE user_id = $1',
      [userId]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}
