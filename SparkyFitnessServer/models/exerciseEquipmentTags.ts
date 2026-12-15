import type { PoolClient } from 'pg';
import { renameBarTags } from '@workspace/shared';
import {
  normalizeToStringArray,
  parseJsonArrayField,
} from '../utils/exerciseJsonFields.js';

/**
 * Puts renamed bars' or machines' new names into the equipment tags of the
 * person's own exercises, so an exercise that named one keeps naming it. Past workout
 * entries keep their own copy of the equipment and are left as they were.
 * Returns how many exercises changed. Runs inside the caller's transaction:
 * the rows are locked as they are read (in id order, so two renames never
 * wait on each other), so an exercise edit made meanwhile is not overwritten.
 * NO KEY UPDATE, since no key changes: rows that reference an exercise (a
 * workout entry being saved) can still be written meanwhile.
 */
export async function renameEquipmentTagsOnExercises(
  client: PoolClient,
  userId: string,
  renames: ReadonlyMap<string, string>
): Promise<number> {
  const result = await client.query<{ id: string; equipment: string }>(
    `SELECT id, equipment FROM exercises
      WHERE user_id = $1 AND equipment IS NOT NULL
        AND equipment <> '' AND equipment <> '[]'
      ORDER BY id
      FOR NO KEY UPDATE`,
    [userId]
  );
  const ids: string[] = [];
  const equipment: string[] = [];
  for (const row of result.rows) {
    const tags = normalizeToStringArray(
      parseJsonArrayField(row.equipment, 'equipment rename')
    );
    const renamed = renameBarTags(tags, renames);
    if (!renamed) continue;
    ids.push(row.id);
    equipment.push(JSON.stringify(renamed));
  }
  if (ids.length === 0) return 0;
  const updated = await client.query(
    `UPDATE exercises AS e
        SET equipment = v.equipment, updated_at = NOW()
       FROM unnest($1::uuid[], $2::text[]) AS v(id, equipment)
      WHERE e.id = v.id AND e.user_id = $3`,
    [ids, equipment, userId]
  );
  const changed = updated.rowCount ?? 0;
  // The rows were locked above, so every one should be written. Fewer means
  // part of the rename did not land: the caller's transaction rolls back
  // rather than leave some exercises on the old name.
  if (changed < ids.length) {
    throw new Error(
      `Renamed equipment on ${changed} of ${ids.length} exercises`
    );
  }
  return changed;
}
