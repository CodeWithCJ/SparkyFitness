import {
  classifyActivitySport,
  type Race,
  type RaceRun,
} from '@workspace/shared';
import { withClient } from '../db/clientScope.js';
import { getClient } from '../db/poolManager.js';
import type { Client } from './runProgramRepository.js';
import { getEntriesWithDistance } from './runGoalRepository.js';

/** The columns a request may set, all named as the API names them. */
export const RACE_WRITE_COLUMNS = [
  'name',
  'race_date',
  'distance_km',
  'surface',
  'goal_seconds',
  'official_seconds',
  'place',
  'field_size',
  'category',
  'notes',
  'exercise_entry_id',
  'pacing_strategy',
  'pacing_route_id',
] as const;

export type RaceValues = Partial<
  Record<(typeof RACE_WRITE_COLUMNS)[number], string | number | null>
>;

export interface StoredRace extends Race {
  result_prompted: boolean;
}

const SELECT_RACES = `SELECT r.id, r.name,
  to_char(r.race_date, 'YYYY-MM-DD') AS race_day, r.distance_km, r.surface,
  r.goal_seconds, r.official_seconds, r.place, r.field_size, r.category,
  r.notes, r.exercise_entry_id, r.result_prompted_at,
  r.pacing_strategy, r.pacing_route_id,
  to_char(e.entry_date, 'YYYY-MM-DD') AS run_day, e.exercise_name,
  e.distance AS run_distance, e.duration_minutes, e.source AS run_source,
  COALESCE(NULLIF(s.nickname, ''), s.name) AS run_shoe,
  EXISTS (SELECT 1 FROM run_goals g
           WHERE g.user_id = r.user_id AND g.race_id = r.id) AS is_countdown
  FROM races r
  LEFT JOIN exercise_entries e
    ON e.id = r.exercise_entry_id AND e.user_id = r.user_id
  LEFT JOIN shoes s ON s.id = e.shoe_id
 WHERE r.user_id = $1`;

const optionalNumber = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value);

function mapRow(row: Record<string, unknown>): StoredRace {
  const entryId = (row.exercise_entry_id as string | null) ?? null;
  return {
    id: String(row.id),
    name: (row.name as string | null) ?? null,
    race_date: String(row.race_day),
    distance_km: optionalNumber(row.distance_km),
    surface: row.surface as Race['surface'],
    goal_seconds: optionalNumber(row.goal_seconds),
    official_seconds: optionalNumber(row.official_seconds),
    place: optionalNumber(row.place),
    field_size: optionalNumber(row.field_size),
    category: (row.category as string | null) ?? null,
    notes: (row.notes as string | null) ?? null,
    exercise_entry_id: entryId,
    run:
      entryId && row.run_day
        ? {
            id: entryId,
            day: String(row.run_day),
            name: (row.exercise_name as string | null) ?? null,
            distance_km: optionalNumber(row.run_distance),
            duration_minutes: optionalNumber(row.duration_minutes),
            source: (row.run_source as string | null) ?? null,
            shoe: (row.run_shoe as string | null) ?? null,
          }
        : null,
    is_countdown: row.is_countdown === true,
    pacing_strategy: (row.pacing_strategy as Race['pacing_strategy']) ?? null,
    pacing_route_id: (row.pacing_route_id as string | null) ?? null,
    result_prompted: row.result_prompted_at !== null,
  };
}

export async function withRaceTransaction<T>(
  userId: string,
  authenticatedUserId: string | undefined,
  work: (client: Client) => Promise<T>
): Promise<T> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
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

export async function listRaces(
  userId: string,
  authenticatedUserId?: string
): Promise<StoredRace[]> {
  return withClient(
    { targetUserId: userId, actorUserId: authenticatedUserId },
    async (db) => {
      const result = await db.query(
        `${SELECT_RACES} ORDER BY r.race_date DESC, r.created_at DESC`,
        [userId]
      );
      return result.rows.map(mapRow);
    }
  );
}

export async function getRaceWith(
  client: Client,
  userId: string,
  raceId: string
): Promise<StoredRace | null> {
  const result = await client.query(`${SELECT_RACES} AND r.id = $2`, [
    userId,
    raceId,
  ]);
  return result.rows[0] ? mapRow(result.rows[0]) : null;
}

export async function insertRaceWith(
  client: Client,
  userId: string,
  values: RaceValues & { race_date: string }
): Promise<string> {
  const columns = RACE_WRITE_COLUMNS.filter((c) => values[c] !== undefined);
  const result = await client.query(
    `INSERT INTO races (user_id, ${columns.join(', ')})
     VALUES ($1, ${columns.map((_, i) => `$${i + 2}`).join(', ')})
     RETURNING id`,
    [userId, ...columns.map((c) => values[c])]
  );
  return result.rows[0].id as string;
}

export async function updateRaceWith(
  client: Client,
  userId: string,
  raceId: string,
  values: RaceValues
): Promise<void> {
  const columns = RACE_WRITE_COLUMNS.filter((c) => values[c] !== undefined);
  const sets = columns.map((c, i) => `${c} = $${i + 3}, `).join('');
  // A race with a result has nothing left to ask.
  await client.query(
    `UPDATE races SET ${sets}updated_at = NOW()${
      values.official_seconds ? ', result_prompted_at = NOW()' : ''
    }
     WHERE id = $1 AND user_id = $2`,
    [raceId, userId, ...columns.map((c) => values[c])]
  );
}

/** The day of the race counted down to, or null when there is none. */
export async function getCountdownDayWith(
  client: Client,
  userId: string
): Promise<string | null> {
  const result = await client.query(
    `SELECT to_char(r.race_date, 'YYYY-MM-DD') AS day
       FROM run_goals g JOIN races r ON r.id = g.race_id
      WHERE g.user_id = $1`,
    [userId]
  );
  return (result.rows[0]?.day as string | undefined) ?? null;
}

export async function setCountdownWith(
  client: Client,
  userId: string,
  raceId: string
): Promise<void> {
  await client.query(
    `INSERT INTO run_goals (user_id, race_id) VALUES ($1, $2)
     ON CONFLICT ON CONSTRAINT uq_run_goals_user
     DO UPDATE SET race_id = $2, updated_at = NOW()`,
    [userId, raceId]
  );
}

export async function clearCountdownWith(
  client: Client,
  userId: string,
  raceId: string
): Promise<void> {
  await client.query(
    `UPDATE run_goals SET race_id = NULL, updated_at = NOW()
      WHERE user_id = $1 AND race_id = $2`,
    [userId, raceId]
  );
}

export async function ownsExerciseEntryWith(
  client: Client,
  userId: string,
  entryId: string
): Promise<boolean> {
  const result = await client.query(
    'SELECT 1 FROM exercise_entries WHERE id = $1 AND user_id = $2',
    [entryId, userId]
  );
  return result.rows.length > 0;
}

export async function ownsRouteWith(
  client: Client,
  userId: string,
  routeId: string
): Promise<boolean> {
  const result = await client.query(
    'SELECT 1 FROM routes WHERE id = $1 AND user_id = $2',
    [routeId, userId]
  );
  return result.rows.length > 0;
}

export async function markResultPrompted(
  userId: string,
  raceId: string,
  authenticatedUserId?: string
): Promise<boolean> {
  return withClient(
    { targetUserId: userId, actorUserId: authenticatedUserId },
    async (db) => {
      const result = await db.query(
        `UPDATE races SET result_prompted_at = NOW()
          WHERE id = $1 AND user_id = $2 RETURNING id`,
        [raceId, userId]
      );
      return result.rows.length > 0;
    }
  );
}

export async function deleteRace(
  userId: string,
  raceId: string,
  authenticatedUserId?: string
): Promise<boolean> {
  return withClient(
    { targetUserId: userId, actorUserId: authenticatedUserId },
    async (db) => {
      const result = await db.query(
        'DELETE FROM races WHERE id = $1 AND user_id = $2 RETURNING id',
        [raceId, userId]
      );
      return result.rows.length > 0;
    }
  );
}

/** The runs logged on a day, longest first. */
export async function getRunsOn(
  userId: string,
  day: string,
  authenticatedUserId?: string
): Promise<RaceRun[]> {
  const entries = await getEntriesWithDistance(
    userId,
    day,
    day,
    authenticatedUserId
  );
  return entries
    .filter(
      (entry) =>
        classifyActivitySport({
          exerciseName: entry.exerciseName,
          category: entry.category,
          notes: entry.notes,
        }).sport === 'running'
    )
    .sort((a, b) => b.distanceKm - a.distanceKm)
    .map((entry) => ({
      id: entry.id,
      day: entry.day,
      name: entry.exerciseName ?? null,
      distance_km: entry.distanceKm,
      duration_minutes: entry.durationMinutes,
    }));
}
