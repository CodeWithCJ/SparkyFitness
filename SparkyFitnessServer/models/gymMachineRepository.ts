import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import {
  equipmentNameClash,
  machineRename,
  plateLoadedMachineNameProblem,
  parseMachineWeightStack,
  type CreateGymMachineBody,
  type GymMachineResponse,
  type UpdateGymMachineBody,
} from '@workspace/shared';
import { renameEquipmentTagsOnExercises } from './exerciseEquipmentTags.js';
import { ValidationError } from '../utils/errors.js';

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
    gm.weight_stack, gm.created_at, gm.updated_at,
    ${presetCountSql('gm')} AS preset_count
  FROM gym_machines gm`;

function toIso(value: unknown): string {
  return new Date(value as string | Date).toISOString();
}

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

/**
 * The person's bar names. `plate_inventory_bar_names` answers only the owner,
 * so for a diary delegate this is empty and their saves are never checked
 * against the owner's private bars.
 */
async function barNamesOf(
  client: PoolClient,
  userId: string
): Promise<string[]> {
  const bars = await client.query<{ name: string }>(
    'SELECT name FROM plate_inventory_bar_names($1::uuid) AS name',
    [userId]
  );
  return bars.rows.map((row) => row.name);
}

/**
 * Refuses a plate-loaded machine named like one of the person's bars:
 * exercises name both in their equipment tags, so the name must point at one.
 */
async function assertNoBarNameClash(
  client: PoolClient,
  userId: string,
  name: string
): Promise<void> {
  if (equipmentNameClash([name], await barNamesOf(client, userId))) {
    throw new ValidationError(
      'A plate-loaded machine cannot share a name with one of your bars'
    );
  }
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

/**
 * Refuses a plate-loaded machine named like another of the person's
 * plate-loaded machines: an exercise tagged with the name would load
 * whichever came first.
 */
async function assertNoMachineNameClash(
  client: PoolClient,
  userId: string,
  name: string,
  machineId: string | null
): Promise<void> {
  const others = await client.query<{ name: string }>(
    `SELECT name FROM gym_machines
      WHERE user_id = $1 AND plate_loaded AND id IS DISTINCT FROM $2::uuid`,
    [userId, machineId]
  );
  if (
    equipmentNameClash(
      [name],
      others.rows.map((row) => row.name)
    )
  ) {
    throw new ValidationError(
      'Another plate-loaded machine already has this name'
    );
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
    if (data.plate_loaded) {
      await assertNoBarNameClash(client, userId, data.name);
      await assertNoMachineNameClash(client, userId, data.name, null);
    }
    // Returned by the INSERT itself: a later lookup could miss a machine
    // that another request deleted in between. A new machine has no presets.
    const inserted = await client.query(
      `INSERT INTO gym_machines (
         user_id, name, label, brand, notes,
         plate_loaded, base_weight_kg, weight_horns, weight_stack,
         created_by_user_id, updated_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)
       RETURNING id, user_id, name, label, brand, notes, image_url,
         plate_loaded, base_weight_kg, weight_horns, weight_stack,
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
      ]
    );
    return mapRow(inserted.rows[0]);
  } finally {
    client.release();
  }
}

/**
 * Changes only the fields given; null clears an optional one. Renaming a
 * plate-loaded machine also renames it in the equipment tags of the person's
 * own exercises, in the same transaction (`exercises_renamed`).
 */
export async function updateGymMachine(
  userId: string,
  machineId: string,
  data: UpdateGymMachineBody,
  authenticatedUserId?: string
): Promise<GymMachineResponse | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
    const before = await client.query(
      'SELECT name, plate_loaded FROM gym_machines WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [machineId, userId]
    );
    if (before.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    const oldName = String(before.rows[0].name);
    // Exercise tags named this machine only while it was plate loaded; before
    // that, its old name may be a bar's, so switching on never retags.
    const wasPlateLoaded = Boolean(before.rows[0].plate_loaded);
    await client.query(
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
         updated_by_user_id = $13,
         updated_at = NOW()
       WHERE id = $1 AND user_id = $2`,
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
      ]
    );
    const machine = await fetchMachineWithClient(client, userId, machineId);
    // Checked on the saved machine: the update may change the name or the
    // switch alone. The catch below rolls the update back.
    if (machine && plateLoadedMachineNameProblem(machine)) {
      throw new ValidationError(
        'A plate-loaded machine cannot be named after built-in equipment'
      );
    }
    // Only when the name or the switch changes, so an older machine that
    // already shares a bar's name can still be edited otherwise.
    if (
      machine?.plate_loaded &&
      (data.name !== undefined || data.plate_loaded === true)
    ) {
      await assertNoBarNameClash(client, userId, machine.name);
      await assertNoMachineNameClash(client, userId, machine.name, machineId);
    }
    let exercisesRenamed = 0;
    if (machine && wasPlateLoaded && data.name !== undefined) {
      const others = await client.query(
        `SELECT name, plate_loaded FROM gym_machines
          WHERE user_id = $1 AND id <> $2`,
        [userId, machineId]
      );
      const renames = machineRename(
        oldName,
        machine.name,
        machine,
        others.rows.map((row: { name: string; plate_loaded: boolean }) => ({
          name: String(row.name),
          plate_loaded: Boolean(row.plate_loaded),
        }))
      );
      if (renames) {
        // Exercises are the owner's to write, so a delegate's rename could
        // not move the tags and would leave them on the old name.
        if ((authenticatedUserId ?? userId) !== userId) {
          throw new ValidationError(
            'Only the owner can rename a plate-loaded machine, because the rename also updates their exercises'
          );
        }
        // A delegate's save is not checked against the owner's bars, so the
        // old name may also be a bar's: its tags may mean the bar, so they
        // are left alone rather than moved to this machine.
        if (!equipmentNameClash([oldName], await barNamesOf(client, userId))) {
          exercisesRenamed = await renameEquipmentTagsOnExercises(
            client,
            userId,
            renames
          );
        }
      }
    }
    await client.query('COMMIT');
    return machine ? { ...machine, exercises_renamed: exercisesRenamed } : null;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Deletes a machine; preset exercises linked to it lose the link (ON DELETE SET NULL). */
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
           gm.weight_stack, gm.created_at, gm.updated_at,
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
