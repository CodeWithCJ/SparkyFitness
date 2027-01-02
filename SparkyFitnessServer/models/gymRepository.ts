import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import {
  GYMS_PER_USER_MAX,
  type CreateGymBody,
  type GymResponse,
  type UpdateGymBody,
} from '@workspace/shared';

const GYM_COLUMNS = `id, user_id, name, equipment, features, max_dumbbell_kg,
  is_default, sort_order, created_at, updated_at`;

export class GymLimitError extends Error {
  constructor() {
    super(`You can save at most ${GYMS_PER_USER_MAX} gyms.`);
    this.name = 'GymLimitError';
  }
}

function toIso(value: unknown): string {
  return new Date(value as string | Date).toISOString();
}

function mapRow(row: Record<string, unknown>): GymResponse {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    name: String(row.name),
    equipment: (row.equipment as string[] | null) ?? [],
    features: (row.features as string[] | null) ?? [],
    max_dumbbell_kg:
      row.max_dumbbell_kg === null || row.max_dumbbell_kg === undefined
        ? null
        : Number(row.max_dumbbell_kg),
    is_default: row.is_default === true,
    sort_order: Number(row.sort_order ?? 0),
    created_at: toIso(row.created_at),
    updated_at: toIso(row.updated_at),
  };
}

/**
 * Runs `work` in a transaction that holds this person's gym lock, so two
 * requests cannot both decide which gym is the default.
 */
async function withGymLock<T>(
  userId: string,
  authenticatedUserId: string | undefined,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('gyms:' || $1, 0))",
      [userId]
    );
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** The person's gyms in their own order. */
export async function getGyms(
  userId: string,
  authenticatedUserId?: string
): Promise<GymResponse[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT ${GYM_COLUMNS} FROM gyms WHERE user_id = $1
       ORDER BY sort_order, created_at, id`,
      [userId]
    );
    return result.rows.map(mapRow);
  } finally {
    client.release();
  }
}

export async function getGymById(
  userId: string,
  gymId: string,
  authenticatedUserId?: string
): Promise<GymResponse | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT ${GYM_COLUMNS} FROM gyms WHERE id = $1 AND user_id = $2`,
      [gymId, userId]
    );
    return result.rows[0] ? mapRow(result.rows[0]) : null;
  } finally {
    client.release();
  }
}

/**
 * Adds a gym. The first one becomes the default and takes the machines that
 * belong to no gym yet.
 */
export async function createGym(
  userId: string,
  data: CreateGymBody,
  authenticatedUserId?: string
): Promise<GymResponse> {
  const actor = authenticatedUserId ?? userId;
  return withGymLock(userId, authenticatedUserId, async (client) => {
    const existing = await client.query(
      `SELECT COUNT(*)::int AS count,
              COALESCE(MAX(sort_order), -1) AS last_order
       FROM gyms WHERE user_id = $1`,
      [userId]
    );
    const count = Number(existing.rows[0].count);
    if (count >= GYMS_PER_USER_MAX) throw new GymLimitError();
    const isDefault = count === 0 || data.is_default === true;
    if (isDefault && count > 0) {
      await client.query(
        'UPDATE gyms SET is_default = FALSE WHERE user_id = $1 AND is_default',
        [userId]
      );
    }
    const inserted = await client.query(
      `INSERT INTO gyms (
         user_id, name, equipment, features, max_dumbbell_kg, is_default,
         sort_order, created_by_user_id, updated_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)
       RETURNING ${GYM_COLUMNS}`,
      [
        userId,
        data.name,
        data.equipment ?? [],
        data.features ?? [],
        data.max_dumbbell_kg ?? null,
        isDefault,
        Number(existing.rows[0].last_order) + 1,
        actor,
      ]
    );
    const gym = mapRow(inserted.rows[0]);
    if (count === 0) {
      await client.query(
        'UPDATE gym_machines SET gym_id = $1 WHERE user_id = $2 AND gym_id IS NULL',
        [gym.id, userId]
      );
    }
    return gym;
  });
}

/** Changes only the fields given; null clears the dumbbell limit. */
export async function updateGym(
  userId: string,
  gymId: string,
  data: UpdateGymBody,
  authenticatedUserId?: string
): Promise<GymResponse | null> {
  return withGymLock(userId, authenticatedUserId, async (client) => {
    if (data.is_default) {
      // Only when the gym being chosen exists, so a wrong id changes nothing.
      await client.query(
        `UPDATE gyms SET is_default = FALSE
         WHERE user_id = $1 AND is_default AND id <> $2
           AND EXISTS (SELECT 1 FROM gyms WHERE id = $2 AND user_id = $1)`,
        [userId, gymId]
      );
    }
    const result = await client.query(
      `UPDATE gyms SET
         name = COALESCE($3, name),
         equipment = COALESCE($4, equipment),
         features = COALESCE($5, features),
         max_dumbbell_kg = CASE WHEN $6::boolean THEN $7
                                ELSE max_dumbbell_kg END,
         is_default = is_default OR $8::boolean,
         updated_by_user_id = $9,
         updated_at = NOW()
       WHERE id = $1 AND user_id = $2
       RETURNING ${GYM_COLUMNS}`,
      [
        gymId,
        userId,
        data.name ?? null,
        data.equipment ?? null,
        data.features ?? null,
        data.max_dumbbell_kg !== undefined,
        data.max_dumbbell_kg ?? null,
        data.is_default === true,
        authenticatedUserId ?? userId,
      ]
    );
    return result.rows[0] ? mapRow(result.rows[0]) : null;
  });
}

/**
 * Deletes a gym. Its machines and past workouts stay (ON DELETE SET NULL);
 * when it was the default, the first gym left becomes the default.
 */
export async function deleteGym(
  userId: string,
  gymId: string,
  authenticatedUserId?: string
): Promise<boolean> {
  return withGymLock(userId, authenticatedUserId, async (client) => {
    const deleted = await client.query(
      'DELETE FROM gyms WHERE id = $1 AND user_id = $2 RETURNING is_default',
      [gymId, userId]
    );
    if (!deleted.rows[0]) return false;
    if (deleted.rows[0].is_default) {
      await client.query(
        `UPDATE gyms SET is_default = TRUE
         WHERE id = (
           SELECT id FROM gyms WHERE user_id = $1
           ORDER BY sort_order, created_at, id LIMIT 1
         )`,
        [userId]
      );
    }
    return true;
  });
}
