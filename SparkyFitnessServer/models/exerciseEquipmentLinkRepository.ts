import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import {
  equipmentForLink,
  inventoryConfigToBody,
  presetInventory,
  workoutWeightUnit,
  type BarKind,
  type CanonicalEquipment,
  type ExerciseEquipmentLink,
  type SetExerciseEquipmentLinkBody,
} from '@workspace/shared';
import { createPlateInventoryIfAbsentWithClient } from './plateInventoryRepository.js';
import { ValidationError } from '../utils/errors.js';

function mapLink(row: {
  exercise_id: string;
  bar_id: string | null;
  gym_machine_id: string | null;
}): ExerciseEquipmentLink {
  return {
    exercise_id: row.exercise_id,
    bar_id: row.bar_id,
    gym_machine_id: row.gym_machine_id,
  };
}

/** The person's links, one per exercise. */
export async function getExerciseEquipmentLinks(
  userId: string,
  authenticatedUserId?: string
): Promise<ExerciseEquipmentLink[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT exercise_id, bar_id, gym_machine_id
         FROM exercise_equipment_links
        WHERE user_id = $1
        ORDER BY exercise_id`,
      [userId]
    );
    return result.rows.map(mapLink);
  } finally {
    client.release();
  }
}

/**
 * Makes sure the bar exists as a row. A standard bar (`preset-<kind>`) the
 * person never saved lives only in the app's default inventory, so the first
 * link to one saves that default inventory in the person's weight unit, but
 * only when they have no inventory: one that exists, or that another save
 * commits first, is never replaced, and the bar must then be in it.
 */
async function ensureBar(
  client: PoolClient,
  userId: string,
  barId: string,
  actor: string
): Promise<void> {
  if (await lockedBarExists(client, userId, barId)) return;
  if (barId.startsWith('preset-')) {
    const preference = await client.query<{ default_weight_unit: string }>(
      'SELECT default_weight_unit FROM user_preferences WHERE user_id = $1',
      [userId]
    );
    const unit = workoutWeightUnit(preference.rows[0]?.default_weight_unit);
    const preset = presetInventory(unit);
    if (preset.bars.some((presetBar) => presetBar.id === barId)) {
      const created = await createPlateInventoryIfAbsentWithClient(
        client,
        userId,
        inventoryConfigToBody(preset),
        actor
      );
      if (created) return;
      // Another save made the inventory after the first lock found no row.
      if (await lockedBarExists(client, userId, barId)) return;
    }
  }
  throw new ValidationError('That bar is not in your plate inventory');
}

/**
 * Whether the bar is in the person's inventory, and if so with the inventory
 * row share-locked, so a plates-and-bars save waits for this link to commit
 * and never deletes a bar under a link it did not see (see
 * savePlateInventoryWithClient). When the lock found no row but the bar is
 * there, another save made the inventory in between: lock the row it made (a
 * bar always has one) and check the bar again.
 */
async function lockedBarExists(
  client: PoolClient,
  userId: string,
  barId: string
): Promise<boolean> {
  const locked = await lockInventory(client, userId);
  if (!(await barExists(client, userId, barId))) return false;
  if (locked) return true;
  await lockInventory(client, userId);
  return barExists(client, userId, barId);
}

/**
 * Takes the share lock on the inventory row, waiting for a save in progress.
 * False when there is no inventory row, so nothing was locked.
 */
async function lockInventory(
  client: PoolClient,
  userId: string
): Promise<boolean> {
  const result = await client.query(
    'SELECT 1 FROM plate_inventories WHERE user_id = $1 FOR SHARE',
    [userId]
  );
  return (result.rowCount ?? 0) > 0;
}

async function barExists(
  client: PoolClient,
  userId: string,
  barId: string
): Promise<boolean> {
  const bar = await client.query(
    'SELECT 1 FROM plate_bars WHERE user_id = $1 AND id = $2',
    [userId, barId]
  );
  return (bar.rowCount ?? 0) > 0;
}

/**
 * Links an exercise to one of the person's bars or plate-loaded machines,
 * replacing any earlier link. Null when the exercise is not visible to them.
 */
export async function setExerciseEquipmentLink(
  userId: string,
  exerciseId: string,
  body: SetExerciseEquipmentLinkBody,
  authenticatedUserId?: string
): Promise<ExerciseEquipmentLink | null> {
  const actor = authenticatedUserId ?? userId;
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
    // Any exercise the person can see may be linked: their own, a family
    // member's shared one or a public one. RLS decides which.
    const exercise = await client.query(
      'SELECT 1 FROM exercises WHERE id = $1',
      [exerciseId]
    );
    if ((exercise.rowCount ?? 0) === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    const barId = 'bar_id' in body ? body.bar_id : null;
    const machineId = 'gym_machine_id' in body ? body.gym_machine_id : null;
    if (barId) await ensureBar(client, userId, barId, actor);
    if (machineId) {
      const machine = await client.query(
        'SELECT plate_loaded FROM gym_machines WHERE id = $1 AND user_id = $2',
        [machineId, userId]
      );
      const row: { plate_loaded: boolean } | undefined = machine.rows[0];
      if (!row) {
        throw new ValidationError('That machine is not one of yours');
      }
      if (!row.plate_loaded) {
        throw new ValidationError(
          'Only a plate-loaded machine can be linked to an exercise'
        );
      }
    }
    const saved = await client.query(
      `INSERT INTO exercise_equipment_links (
         user_id, exercise_id, bar_id, gym_machine_id
       ) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, exercise_id) DO UPDATE SET
         bar_id = EXCLUDED.bar_id,
         gym_machine_id = EXCLUDED.gym_machine_id,
         updated_at = NOW()
       RETURNING exercise_id, bar_id, gym_machine_id`,
      [userId, exerciseId, barId, machineId]
    );
    await client.query('COMMIT');
    return mapLink(saved.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** Removes an exercise's link; false when it had none. */
export async function deleteExerciseEquipmentLink(
  userId: string,
  exerciseId: string,
  authenticatedUserId?: string
): Promise<boolean> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `DELETE FROM exercise_equipment_links
        WHERE user_id = $1 AND exercise_id = $2`,
      [userId, exerciseId]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}

/**
 * The built-in equipment each linked exercise counts as (a bar by its kind,
 * a plate-loaded machine as machine), by exercise id.
 */
export async function getLinkedEquipment(
  userId: string,
  authenticatedUserId?: string
): Promise<Map<string, CanonicalEquipment>> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT l.exercise_id, b.kind AS bar_kind,
              m.plate_loaded AS machine_plate_loaded
         FROM exercise_equipment_links l
         LEFT JOIN plate_bars b ON b.user_id = l.user_id AND b.id = l.bar_id
         LEFT JOIN gym_machines m ON m.id = l.gym_machine_id
        WHERE l.user_id = $1`,
      [userId]
    );
    const rows: {
      exercise_id: string;
      bar_kind: BarKind | null;
      machine_plate_loaded: boolean | null;
    }[] = result.rows;
    const linked = new Map<string, CanonicalEquipment>();
    for (const row of rows) {
      const equipment = row.bar_kind
        ? equipmentForLink({ bar_kind: row.bar_kind })
        : equipmentForLink({
            machine_plate_loaded: Boolean(row.machine_plate_loaded),
          });
      if (equipment) linked.set(row.exercise_id, equipment);
    }
    return linked;
  } finally {
    client.release();
  }
}
