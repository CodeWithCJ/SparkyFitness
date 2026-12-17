import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import type {
  PlateBar,
  PlateInventoryResponse,
  SavePlateInventoryBody,
} from '@workspace/shared';

const COLUMNS = `id, user_id, weight_unit, plates, collars_enabled,
  collar_weight, created_at, updated_at`;

function toIso(value: unknown): string {
  return new Date(value as string | Date).toISOString();
}

function mapRow(
  row: Record<string, unknown>,
  bars: PlateBar[]
): PlateInventoryResponse {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    weight_unit: row.weight_unit as PlateInventoryResponse['weight_unit'],
    bars,
    plates: row.plates as PlateInventoryResponse['plates'],
    collars_enabled: Boolean(row.collars_enabled),
    collar_weight: Number(row.collar_weight),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

/** The person's bars, in their order. */
async function readBars(
  client: PoolClient,
  userId: string
): Promise<PlateBar[]> {
  const result = await client.query<{
    id: string;
    name: string | null;
    kind: PlateBar['kind'];
    weight: string;
  }>(
    `SELECT id, name, kind, weight FROM plate_bars
      WHERE user_id = $1 ORDER BY position, id`,
    [userId]
  );
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    weight: Number(row.weight),
  }));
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
    if (!result.rows[0]) return null;
    return mapRow(result.rows[0], await readBars(client, userId));
  } finally {
    client.release();
  }
}

/**
 * Creates or replaces the person's inventory on a client inside a
 * transaction. Bars are rows of `plate_bars`, kept by id: a bar left out of
 * the list is deleted, which also removes the exercise links to it. The JSON
 * `bars` column is still written so an older server reads the same bars.
 */
export async function savePlateInventoryWithClient(
  client: PoolClient,
  userId: string,
  data: SavePlateInventoryBody,
  actor: string
): Promise<PlateInventoryResponse> {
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
  await client.query(
    `DELETE FROM plate_bars
      WHERE user_id = $1 AND NOT (id = ANY($2::text[]))`,
    [userId, data.bars.map((bar) => bar.id)]
  );
  await client.query(
    `INSERT INTO plate_bars (
       user_id, id, name, kind, weight, position,
       created_by_user_id, updated_by_user_id
     )
     SELECT $1, b.id, b.name, b.kind, b.weight, (b.ord - 1)::smallint, $3, $3
       FROM ROWS FROM (
         jsonb_to_recordset($2::jsonb)
           AS (id text, name text, kind text, weight numeric)
       ) WITH ORDINALITY AS b(id, name, kind, weight, ord)
     ON CONFLICT (user_id, id) DO UPDATE SET
       name = EXCLUDED.name,
       kind = EXCLUDED.kind,
       weight = EXCLUDED.weight,
       position = EXCLUDED.position,
       updated_by_user_id = EXCLUDED.updated_by_user_id,
       updated_at = NOW()`,
    [userId, JSON.stringify(data.bars), actor]
  );
  return mapRow(result.rows[0], await readBars(client, userId));
}

/** Creates the person's inventory or replaces the one they have. */
export async function savePlateInventory(
  userId: string,
  data: SavePlateInventoryBody,
  authenticatedUserId?: string
): Promise<PlateInventoryResponse> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
    const saved = await savePlateInventoryWithClient(
      client,
      userId,
      data,
      authenticatedUserId ?? userId
    );
    await client.query('COMMIT');
    return saved;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Removes the saved inventory, and with it its bars and the exercise links to
 * them; false when there was none.
 */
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
