import { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';

export interface SplitSessionRow {
  session_id: string;
  entry_date: string;
  exercise_name: string | null;
  category: string | null;
  started_at: Date | null;
  completed_at: Date | null;
}

/** How far back a matching attempt is looked for. */
const RECENT_SESSIONS = 50;

/**
 * The sets of the person's recent split-clock workouts, newest workout first
 * and each in the order it ran. With `beforeSessionId`, only workouts older
 * than that one, so a past workout is compared with the attempt before it.
 */
async function getRecentSplitSessionSets(
  userId: string,
  beforeSessionId: string | null
): Promise<SplitSessionRow[]> {
  const client: PoolClient = await getClient(userId);
  try {
    const result = await client.query(
      `WITH recent AS (
         SELECT p.id, p.entry_date, p.created_at
           FROM exercise_preset_entries p
          WHERE p.user_id = $1
            AND ($2::text IS NULL OR (
              p.id::text <> $2
              AND NOT EXISTS (
                SELECT 1 FROM exercise_preset_entries b
                 WHERE b.user_id = $1 AND b.id::text = $2
                   AND (b.entry_date, b.created_at)
                       <= (p.entry_date, p.created_at)
              )
            ))
            AND EXISTS (
              SELECT 1 FROM exercise_entry_activity_details d
               WHERE d.exercise_preset_entry_id = p.id
                 AND d.detail_type = 'wod_score'
                 AND d.detail_data ? 'kind'
            )
          ORDER BY p.entry_date DESC, p.created_at DESC
          LIMIT $3
       )
       SELECT r.id::text AS session_id,
              to_char(r.entry_date, 'YYYY-MM-DD') AS entry_date,
              e.exercise_name, e.category, s.started_at, s.completed_at
         FROM recent r
         JOIN exercise_entries e ON e.exercise_preset_entry_id = r.id
         JOIN exercise_entry_sets s ON s.exercise_entry_id = e.id
        ORDER BY r.entry_date DESC, r.created_at DESC, r.id,
                 COALESCE(s.started_at, s.completed_at), e.sort_order,
                 s.set_number`,
      [userId, beforeSessionId, RECENT_SESSIONS]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

export default { getRecentSplitSessionSets };
