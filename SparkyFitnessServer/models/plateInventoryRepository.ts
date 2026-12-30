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

interface BarRow {
  id: string;
  name: string | null;
  kind: PlateBar['kind'];
  weight: string | number;
}

function toBars(rows: BarRow[]): PlateBar[] {
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    weight: Number(row.weight),
  }));
}

/** The person's bars, in their order. */
async function readBars(
  client: PoolClient,
  userId: string
): Promise<PlateBar[]> {
  const result = await client.query<BarRow>(
    `SELECT id, name, kind, weight FROM plate_bars
      WHERE user_id = $1 ORDER BY position, id`,
    [userId]
  );
  return toBars(result.rows);
}

/** Inserts the bars in their order, or updates the ones already stored. */
async function upsertBars(
  client: PoolClient,
  userId: string,
  bars: SavePlateInventoryBody['bars'],
  actor: string
): Promise<void> {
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
    [userId, JSON.stringify(bars), actor]
  );
}

export async function getPlateInventory(
  userId: string,
  authenticatedUserId?: string
): Promise<PlateInventoryResponse | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    // One statement, so the inventory and its bars come from the same
    // snapshot even while a save commits between them.
    const result = await client.query(
      `SELECT ${COLUMNS},
              COALESCE(
                (SELECT json_agg(
                          json_build_object(
                            'id', b.id, 'name', b.name,
                            'kind', b.kind, 'weight', b.weight
                          )
                          ORDER BY b.position, b.id
                        )
                   FROM plate_bars b
                  WHERE b.user_id = plate_inventories.user_id),
                '[]'::json
              ) AS bar_rows
         FROM plate_inventories
        WHERE user_id = $1`,
      [userId]
    );
    const row = result.rows[0];
    if (!row) return null;
    return mapRow(row, toBars(row.bar_rows as BarRow[]));
  } finally {
    client.release();
  }
}

/**
 * A save refused because the inventory changed after the form was opened
 * (`expected_updated_at` no longer matches), or because a save that does not
 * say which inventory it was edited from would delete a bar an exercise is
 * linked to. Nothing is changed.
 */
export class PlateInventoryChangedError extends Error {
  constructor() {
    super('Your plates and bars changed since this form was opened');
    this.name = 'PlateInventoryChangedError';
  }
}

/**
 * Creates or replaces the person's inventory on a client inside a
 * transaction. Bars are rows of `plate_bars`, kept by id: a bar left out of
 * the list is deleted, which also removes the exercise links to it. A save
 * edited from an inventory that has changed since is refused, so it never
 * deletes or overwrites what it did not see; one from an older client (no
 * `expected_updated_at`) is refused only when it would delete a linked bar.
 * The JSON `bars` column is still written so an older server reads the same
 * bars.
 */
async function savePlateInventoryWithClient(
  client: PoolClient,
  userId: string,
  data: SavePlateInventoryBody,
  actor: string
): Promise<PlateInventoryResponse> {
  const expected = data.expected_updated_at;
  if (expected !== undefined) {
    // Locked until commit, so nothing changes between the check and the save.
    const current = await client.query<{ updated_at: Date }>(
      'SELECT updated_at FROM plate_inventories WHERE user_id = $1 FOR UPDATE',
      [userId]
    );
    const stored = current.rows[0] ? toIso(current.rows[0].updated_at) : null;
    if (stored !== (expected === null ? null : toIso(expected))) {
      throw new PlateInventoryChangedError();
    }
  }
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
     WHERE NOT $8::boolean
     RETURNING ${COLUMNS}`,
    [
      userId,
      data.weight_unit,
      JSON.stringify(data.bars),
      JSON.stringify(data.plates),
      data.collars_enabled,
      data.collar_weight,
      actor,
      // Edited from no inventory: one saved meanwhile is not replaced.
      expected === null,
    ]
  );
  if (!result.rows[0]) throw new PlateInventoryChangedError();
  const sentIds = data.bars.map((bar) => bar.id);
  if (expected === undefined) {
    // Checked under the row lock the save now holds; a link being written
    // takes a share lock on the same row first (exerciseEquipmentLinkRepository),
    // so it is either seen here or waits and then finds its bar gone.
    const linked = await client.query(
      `SELECT 1 FROM exercise_equipment_links
        WHERE user_id = $1 AND bar_id IS NOT NULL
          AND NOT (bar_id = ANY($2::text[]))
        LIMIT 1`,
      [userId, sentIds]
    );
    if ((linked.rowCount ?? 0) > 0) throw new PlateInventoryChangedError();
  }
  await client.query(
    `DELETE FROM plate_bars
      WHERE user_id = $1 AND NOT (id = ANY($2::text[]))`,
    [userId, sentIds]
  );
  await upsertBars(client, userId, data.bars, actor);
  return mapRow(result.rows[0], await readBars(client, userId));
}

/**
 * Saves `data` as the person's inventory only when they have none, on a
 * client inside a transaction; true when it was saved. An inventory that
 * exists, or one another save commits first, is left exactly as it is.
 */
export async function createPlateInventoryIfAbsentWithClient(
  client: PoolClient,
  userId: string,
  data: SavePlateInventoryBody,
  actor: string
): Promise<boolean> {
  const result = await client.query(
    `INSERT INTO plate_inventories (
       user_id, weight_unit, bars, plates, collars_enabled, collar_weight,
       created_by_user_id, updated_by_user_id
     ) VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6, $7, $7)
     ON CONFLICT (user_id) DO NOTHING
     RETURNING id`,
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
  if ((result.rowCount ?? 0) === 0) return false;
  await upsertBars(client, userId, data.bars, actor);
  return true;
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
