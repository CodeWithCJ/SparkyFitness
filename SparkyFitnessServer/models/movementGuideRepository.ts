import { withClient } from '../db/clientScope.js';
import {
  movementGuideResponseSchema,
  type MovementGuideResponse,
  type SaveMovementGuideBody,
} from '@workspace/shared';

const COLUMNS = 'id, exercise_id, source, view, guide, reps_taught, updated_at';

function mapRow(row: Record<string, unknown>): MovementGuideResponse {
  return movementGuideResponseSchema.parse({
    ...row,
    updated_at: new Date(row.updated_at as string | Date).toISOString(),
  });
}

export async function listMovementGuides(
  userId: string,
  exerciseId: string | undefined,
  authenticatedUserId?: string
): Promise<MovementGuideResponse[]> {
  return withClient(
    { targetUserId: userId, actorUserId: authenticatedUserId },
    async (client) => {
      const result = await client.query(
        `SELECT ${COLUMNS} FROM exercise_movement_guides
         WHERE user_id = $1 AND ($2::uuid IS NULL OR exercise_id = $2::uuid)
         ORDER BY updated_at DESC`,
        [userId, exerciseId ?? null]
      );
      return result.rows.map(mapRow);
    }
  );
}

/**
 * Creates or replaces one guide. Selecting from exercises applies its row
 * security, which the foreign key alone would not; null when not visible.
 */
export async function saveMovementGuide(
  userId: string,
  data: SaveMovementGuideBody,
  authenticatedUserId?: string
): Promise<MovementGuideResponse | null> {
  return withClient(
    { targetUserId: userId, actorUserId: authenticatedUserId },
    async (client) => {
      const actor = authenticatedUserId ?? userId;
      const result = await client.query(
        `INSERT INTO exercise_movement_guides (
           user_id, exercise_id, source, view, guide, reps_taught,
           created_by_user_id, updated_by_user_id
         )
         SELECT $1, e.id, $3, $4, $5::jsonb, $6, $7, $7
         FROM exercises e
         WHERE e.id = $2
         ON CONFLICT (user_id, exercise_id, source, view) DO UPDATE SET
           guide = EXCLUDED.guide,
           reps_taught = EXCLUDED.reps_taught,
           updated_by_user_id = EXCLUDED.updated_by_user_id,
           updated_at = NOW()
         RETURNING ${COLUMNS}`,
        [
          userId,
          data.exercise_id,
          data.source,
          data.view,
          JSON.stringify(data.guide),
          data.guide.reps,
          actor,
        ]
      );
      return result.rows[0] ? mapRow(result.rows[0]) : null;
    }
  );
}

/** Removes one guide; false when there was none. */
export async function deleteMovementGuide(
  userId: string,
  id: string,
  authenticatedUserId?: string
): Promise<boolean> {
  return withClient(
    { targetUserId: userId, actorUserId: authenticatedUserId },
    async (client) => {
      const result = await client.query(
        'DELETE FROM exercise_movement_guides WHERE id = $1 AND user_id = $2',
        [id, userId]
      );
      return (result.rowCount ?? 0) > 0;
    }
  );
}
