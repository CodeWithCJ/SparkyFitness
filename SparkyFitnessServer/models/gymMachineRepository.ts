import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import {
  parseMachineWeightStack,
  type CreateGymMachineBody,
  type GymMachineResponse,
  type UpdateGymMachineBody,
} from '@workspace/shared';

// The presets the reader can see that link a machine, for the machine row
// named `alias`. The alias is always a constant of this file, never input.
const presetCountSql = (alias: string) => `(
      SELECT COUNT(DISTINCT wpe.workout_preset_id)
      FROM workout_preset_exercises wpe
      WHERE wpe.machine_id = ${alias}.id
    )`;

// preset_count counts presets the reader can see that link the machine.
const MACHINE_SELECT = `
  SELECT
    gm.id, gm.user_id, gm.name, gm.label, gm.brand, gm.notes, gm.image_url,
    gm.plate_loaded, gm.base_weight_kg, gm.weight_horns,
    gm.weight_stack, gm.gym_id, gm.created_at, gm.updated_at,
    ${presetCountSql('gm')} AS preset_count
  FROM gym_machines gm`;

function toIso(value: unknown): string {
  return new Date(value as string | Date).toISOString();
}

// A gym id is only stored when it names one of this person's gyms: the
// foreign key alone would accept someone else's. `param` and `owner` are
// placeholders written in this file, never input.
const ownGymSql = (param: string, owner: string) =>
  `(SELECT g.id FROM gyms g WHERE g.id = ${param} AND g.user_id = ${owner})`;

function textOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function mapRow(row: Record<string, unknown>): GymMachineResponse {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    name: String(row.name),
    label: textOrNull(row.label),
    brand: textOrNull(row.brand),
    notes: textOrNull(row.notes),
    image_url: textOrNull(row.image_url),
    plate_loaded: Boolean(row.plate_loaded),
    base_weight_kg:
      row.base_weight_kg === null || row.base_weight_kg === undefined
        ? null
        : Number(row.base_weight_kg),
    weight_horns: Number(row.weight_horns ?? 2),
    weight_stack: parseMachineWeightStack(row.weight_stack),
    preset_count: Number(row.preset_count ?? 0),
    gym_id: textOrNull(row.gym_id),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

async function fetchMachineWithClient(
  client: PoolClient,
  userId: string,
  machineId: string
): Promise<GymMachineResponse | null> {
  const result = await client.query(
    `${MACHINE_SELECT} WHERE gm.id = $1 AND gm.user_id = $2`,
    [machineId, userId]
  );
  return result.rows[0] ? mapRow(result.rows[0]) : null;
}

/** The person's machines, ordered by label (machines without one last), then name. */
export async function getGymMachines(
  userId: string,
  authenticatedUserId?: string
): Promise<GymMachineResponse[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `${MACHINE_SELECT}
       WHERE gm.user_id = $1
       ORDER BY gm.label IS NULL, lower(gm.label), lower(gm.name), gm.created_at`,
      [userId]
    );
    return result.rows.map(mapRow);
  } finally {
    client.release();
  }
}

export async function getGymMachineById(
  userId: string,
  machineId: string,
  authenticatedUserId?: string
): Promise<GymMachineResponse | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    return await fetchMachineWithClient(client, userId, machineId);
  } finally {
    client.release();
  }
}

export async function createGymMachine(
  userId: string,
  data: CreateGymMachineBody,
  authenticatedUserId?: string
): Promise<GymMachineResponse> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const actor = authenticatedUserId ?? userId;
    // Returned by the INSERT itself: a later lookup could miss a machine
    // that another request deleted in between. A new machine has no presets.
    const inserted = await client.query(
      `INSERT INTO gym_machines (
         user_id, name, label, brand, notes,
         plate_loaded, base_weight_kg, weight_horns, weight_stack,
         created_by_user_id, updated_by_user_id, gym_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10,
         ${ownGymSql('$11', '$1')})
       RETURNING id, user_id, name, label, brand, notes, image_url,
         plate_loaded, base_weight_kg, weight_horns, weight_stack, gym_id,
         created_at, updated_at, 0 AS preset_count`,
      [
        userId,
        data.name,
        data.label ?? null,
        data.brand ?? null,
        data.notes ?? null,
        data.plate_loaded ?? false,
        data.base_weight_kg ?? null,
        data.weight_horns ?? 2,
        data.weight_stack ? JSON.stringify(data.weight_stack) : null,
        actor,
        data.gym_id ?? null,
      ]
    );
    return mapRow(inserted.rows[0]);
  } finally {
    client.release();
  }
}

/** Changes only the fields given; null clears an optional one. */
export async function updateGymMachine(
  userId: string,
  machineId: string,
  data: UpdateGymMachineBody,
  authenticatedUserId?: string
): Promise<GymMachineResponse | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `UPDATE gym_machines SET
         name = CASE WHEN $3::boolean THEN $4 ELSE name END,
         label = CASE WHEN $5::boolean THEN $6 ELSE label END,
         brand = CASE WHEN $7::boolean THEN $8 ELSE brand END,
         notes = CASE WHEN $9::boolean THEN $10 ELSE notes END,
         weight_stack = CASE WHEN $11::boolean THEN $12::jsonb
                             ELSE weight_stack END,
         plate_loaded = CASE WHEN $14::boolean THEN $15 ELSE plate_loaded END,
         base_weight_kg = CASE WHEN $16::boolean THEN $17::numeric ELSE base_weight_kg END,
         weight_horns = CASE WHEN $18::boolean THEN $19::smallint ELSE weight_horns END,
         gym_id = CASE WHEN $20::boolean THEN ${ownGymSql('$21', '$2')}
                       ELSE gym_id END,
         updated_by_user_id = $13,
         updated_at = NOW()
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
      [
        machineId,
        userId,
        data.name !== undefined,
        data.name ?? null,
        data.label !== undefined,
        data.label ?? null,
        data.brand !== undefined,
        data.brand ?? null,
        data.notes !== undefined,
        data.notes ?? null,
        data.weight_stack !== undefined,
        data.weight_stack ? JSON.stringify(data.weight_stack) : null,
        authenticatedUserId ?? userId,
        data.plate_loaded !== undefined,
        data.plate_loaded ?? false,
        data.base_weight_kg !== undefined,
        data.base_weight_kg ?? null,
        data.weight_horns !== undefined,
        data.weight_horns ?? 2,
        data.gym_id !== undefined,
        data.gym_id ?? null,
      ]
    );
    if (result.rowCount === 0) return null;
    return await fetchMachineWithClient(client, userId, machineId);
  } finally {
    client.release();
  }
}

/**
 * Deletes a machine; preset exercises linked to it lose the link (ON DELETE
 * SET NULL) and exercise equipment links to it are removed (ON DELETE CASCADE).
 */
export async function deleteGymMachine(
  userId: string,
  machineId: string,
  authenticatedUserId?: string
): Promise<boolean> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      'DELETE FROM gym_machines WHERE id = $1 AND user_id = $2',
      [machineId, userId]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}

/**
 * Sets (or, with null, clears) a machine's photo. Returns the updated machine
 * and the photo it had before so the caller can delete the replaced file, or
 * null when the machine does not exist.
 */
export async function setGymMachineImage(
  userId: string,
  machineId: string,
  imageUrl: string | null,
  authenticatedUserId?: string
): Promise<{
  machine: GymMachineResponse;
  previousImageUrl: string | null;
} | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    // One statement reads the old photo (locking the row), writes the new one
    // and returns the machine. So two saves at the same moment can't both see
    // the same old photo and leave a file nothing deletes, and nothing can
    // fail between the write and the answer, which would leave the caller not
    // knowing whether the new photo was saved.
    const result = await client.query(
      `WITH previous AS (
         SELECT image_url FROM gym_machines
          WHERE id = $1 AND user_id = $2
            FOR UPDATE
       ),
       updated AS (
         UPDATE gym_machines gm SET
           image_url = $3,
           updated_by_user_id = $4,
           updated_at = NOW()
         FROM previous
         WHERE gm.id = $1 AND gm.user_id = $2
         RETURNING gm.id, gm.user_id, gm.name, gm.label, gm.brand, gm.notes,
           gm.image_url, gm.plate_loaded, gm.base_weight_kg, gm.weight_horns,
           gm.weight_stack, gm.gym_id, gm.created_at, gm.updated_at,
           previous.image_url AS previous_image_url
       )
       SELECT updated.*,
         ${presetCountSql('updated')} AS preset_count
       FROM updated`,
      [machineId, userId, imageUrl, authenticatedUserId ?? userId]
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      machine: mapRow(row),
      previousImageUrl: textOrNull(row.previous_image_url),
    };
  } finally {
    client.release();
  }
}
