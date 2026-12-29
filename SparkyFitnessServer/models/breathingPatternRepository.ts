import {
  BREATHING_PATTERNS_MAX,
  type BreathingPatternResponse,
  type SaveBreathingPatternBody,
} from '@workspace/shared';
import { getClient } from '../db/poolManager.js';

const COLUMNS = 'id, name, inhale, hold_in, exhale, hold_out';

export async function listBreathingPatterns(
  userId: string,
  authenticatedUserId?: string
): Promise<BreathingPatternResponse[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT ${COLUMNS} FROM breathing_patterns
       WHERE user_id = $1
       ORDER BY LOWER(name)`,
      [userId]
    );
    return result.rows as BreathingPatternResponse[];
  } finally {
    client.release();
  }
}

/**
 * Saves a pattern, replacing the one with the same name. Null when the person
 * already has as many patterns as they can keep and this name is a new one.
 */
export async function saveBreathingPattern(
  userId: string,
  data: SaveBreathingPatternBody,
  authenticatedUserId?: string
): Promise<BreathingPatternResponse | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
    // One save at a time per person: the count below does not lock rows, so two
    // saves under new names could both see room for one more.
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `breathing_patterns:${userId}`,
    ]);
    const result = await client.query(
      `INSERT INTO breathing_patterns
         (user_id, name, inhale, hold_in, exhale, hold_out)
       SELECT $1::uuid, $2::varchar, $3::smallint, $4::smallint, $5::smallint,
              $6::smallint
        WHERE (SELECT COUNT(*) FROM breathing_patterns
                WHERE user_id = $1::uuid
                  AND LOWER(name) <> LOWER($2::varchar)) < $7::int
       ON CONFLICT (user_id, LOWER(name)) DO UPDATE SET
         name = EXCLUDED.name,
         inhale = EXCLUDED.inhale,
         hold_in = EXCLUDED.hold_in,
         exhale = EXCLUDED.exhale,
         hold_out = EXCLUDED.hold_out,
         updated_at = NOW()
       RETURNING ${COLUMNS}`,
      [
        userId,
        data.name,
        data.inhale,
        data.hold_in,
        data.exhale,
        data.hold_out,
        BREATHING_PATTERNS_MAX,
      ]
    );
    await client.query('COMMIT');
    return (result.rows[0] as BreathingPatternResponse | undefined) ?? null;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function deleteBreathingPattern(
  userId: string,
  patternId: string,
  authenticatedUserId?: string
): Promise<boolean> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      'DELETE FROM breathing_patterns WHERE user_id = $1 AND id = $2',
      [userId, patternId]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}
