import type { PoolClient } from 'pg';
import {
  INJURY_LIMITS,
  addDays,
  classifyActivitySport,
  injuryAreaHasSide,
  startOfWeek,
  type CreateInjuryBody,
  type CreateInjuryCheckinBody,
  type Injury,
  type InjuryCheckin,
  type InjuryDetail,
  type InjuryTrainingWeek,
  type UpdateInjuryBody,
} from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import {
  coveredByLinkedSyncSql,
  supersededSetsSql,
} from '../utils/exerciseLoadSql.js';

/** The change would leave a sided area without a side, or the reverse. */
export class InjurySideError extends Error {}
/** The recovery date is before the injury started. */
export class InjuryDatesError extends Error {}
/** A recovered injury takes no new ratings. */
export class InjuryRecoveredError extends Error {}
/** The diary entry to rate is not the person's own. */
export class InjuryEntryNotFoundError extends Error {}

const CHECKIN_COLUMNS = `c.id, c.injury_id, c.moment, c.pain,
  to_char(c.entry_date, 'YYYY-MM-DD') AS entry_date, c.checked_at,
  c.exercise_entry_id`;

const INJURY_SELECT = `SELECT i.id, i.area, i.side,
    to_char(i.started_on, 'YYYY-MM-DD') AS started_on,
    to_char(i.recovered_on, 'YYYY-MM-DD') AS recovered_on,
    i.feeling, i.note, i.advice,
    (SELECT row_to_json(latest) FROM (
       SELECT ${CHECKIN_COLUMNS} FROM injury_checkins c
        WHERE c.injury_id = i.id
        ORDER BY c.entry_date DESC, c.checked_at DESC
        LIMIT 1) latest) AS latest_checkin
  FROM injuries i`;

interface CheckinRow extends Omit<InjuryCheckin, 'checked_at'> {
  checked_at: string | Date;
}

interface InjuryRow extends Omit<Injury, 'latest_checkin'> {
  latest_checkin: CheckinRow | null;
}

const toCheckin = (row: CheckinRow): InjuryCheckin => ({
  ...row,
  checked_at: new Date(row.checked_at).toISOString(),
});

const toInjury = (row: InjuryRow): Injury => ({
  ...row,
  latest_checkin: row.latest_checkin ? toCheckin(row.latest_checkin) : null,
});

async function withClient<T>(
  userId: string,
  authenticatedUserId: string | undefined,
  run: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    return await run(client);
  } finally {
    client.release();
  }
}

async function readInjury(
  client: PoolClient,
  userId: string,
  id: string
): Promise<Injury | null> {
  const result = await client.query<InjuryRow>(
    `${INJURY_SELECT} WHERE i.user_id = $1 AND i.id = $2`,
    [userId, id]
  );
  const row = result.rows[0];
  return row ? toInjury(row) : null;
}

/** Open injuries first, newest first within each group. */
export async function listInjuries(
  userId: string,
  authenticatedUserId?: string
): Promise<Injury[]> {
  return withClient(userId, authenticatedUserId, async (client) => {
    const result = await client.query<InjuryRow>(
      `${INJURY_SELECT} WHERE i.user_id = $1
        ORDER BY (i.recovered_on IS NOT NULL), i.started_on DESC, i.created_at DESC`,
      [userId]
    );
    return result.rows.map(toInjury);
  });
}

/**
 * Running distance and lifting sets per week, Monday first, ending with the
 * week of `end`. A workout linked to its watch recording counts once.
 */
async function readTrainingWeeks(
  client: PoolClient,
  userId: string,
  end: string
): Promise<InjuryTrainingWeek[]> {
  const lastStart = startOfWeek(end, 1);
  const starts = Array.from({ length: INJURY_LIMITS.trainingWeeks }, (_, i) =>
    addDays(lastStart, -7 * (INJURY_LIMITS.trainingWeeks - 1 - i))
  );
  const range = [userId, starts[0], addDays(lastStart, 6)];

  const distance = await client.query<{
    entry_date: string;
    exercise_name: string;
    category: string | null;
    distance: number;
  }>(
    `SELECT to_char(e.entry_date, 'YYYY-MM-DD') AS entry_date,
            COALESCE(e.exercise_name, '') AS exercise_name, e.category,
            e.distance::float8 AS distance
       FROM exercise_entries e
      WHERE e.user_id = $1 AND e.entry_date BETWEEN $2 AND $3
        AND e.distance > 0
        AND e.modality IS DISTINCT FROM 'weight_distance'
        AND NOT ${coveredByLinkedSyncSql('e', 'distance')}`,
    range
  );
  const sets = await client.query<{ entry_date: string; sets: number }>(
    `SELECT to_char(e.entry_date, 'YYYY-MM-DD') AS entry_date,
            COUNT(*)::int AS sets
       FROM exercise_entry_sets s
       JOIN exercise_entries e ON e.id = s.exercise_entry_id
      WHERE e.user_id = $1 AND e.entry_date BETWEEN $2 AND $3
        AND e.modality IN ('weight_reps', 'bodyweight_reps', 'reps_only')
        AND s.reps > 0
        AND NOT ${supersededSetsSql('e')}
      GROUP BY e.entry_date`,
    range
  );

  return starts.map((weekStart) => {
    const inWeek = (day: string) => startOfWeek(day, 1) === weekStart;
    const runKm = distance.rows
      .filter(
        (row) =>
          inWeek(row.entry_date) &&
          classifyActivitySport({
            exerciseName: row.exercise_name,
            category: row.category,
          }).sport === 'running'
      )
      .reduce((total, row) => total + row.distance, 0);
    return {
      week_start: weekStart,
      run_km: Math.round(runKm * 100) / 100,
      lifting_sets: sets.rows
        .filter((row) => inWeek(row.entry_date))
        .reduce((total, row) => total + row.sets, 0),
    };
  });
}

export async function getInjury(
  userId: string,
  id: string,
  today: string,
  authenticatedUserId?: string
): Promise<InjuryDetail | null> {
  return withClient(userId, authenticatedUserId, async (client) => {
    const injury = await readInjury(client, userId, id);
    if (!injury) return null;
    const checkins = await client.query<CheckinRow>(
      `SELECT ${CHECKIN_COLUMNS} FROM injury_checkins c
        WHERE c.user_id = $1 AND c.injury_id = $2
        ORDER BY c.entry_date, c.checked_at`,
      [userId, id]
    );
    return {
      ...injury,
      checkins: checkins.rows.map(toCheckin),
      weeks: await readTrainingWeeks(
        client,
        userId,
        injury.recovered_on ?? today
      ),
    };
  });
}

export async function createInjury(
  userId: string,
  body: CreateInjuryBody,
  authenticatedUserId?: string
): Promise<Injury> {
  return withClient(userId, authenticatedUserId, async (client) => {
    const result = await client.query<{ id: string }>(
      `INSERT INTO injuries
         (user_id, area, side, started_on, feeling, note, advice)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        userId,
        body.area,
        body.side,
        body.started_on,
        body.feeling ?? null,
        body.note ?? null,
        body.advice ?? null,
      ]
    );
    return (await readInjury(client, userId, result.rows[0]!.id))!;
  });
}

const UPDATABLE = [
  'area',
  'side',
  'started_on',
  'recovered_on',
  'feeling',
  'note',
  'advice',
] as const;

/** Changes only the fields sent. Null when there is no such injury. */
export async function updateInjury(
  userId: string,
  id: string,
  body: UpdateInjuryBody,
  authenticatedUserId?: string
): Promise<Injury | null> {
  return withClient(userId, authenticatedUserId, async (client) => {
    const current = await readInjury(client, userId, id);
    if (!current) return null;
    const next = { ...current, ...body };
    if (injuryAreaHasSide(next.area) === (next.side === 'none')) {
      throw new InjurySideError();
    }
    if (next.recovered_on !== null && next.recovered_on < next.started_on) {
      throw new InjuryDatesError();
    }
    const fields = UPDATABLE.filter((field) => body[field] !== undefined);
    if (fields.length === 0) return current;
    // Column names come from UPDATABLE, never from the request.
    const assignments = fields.map((field, i) => `${field} = $${i + 3}`);
    await client.query(
      `UPDATE injuries SET ${assignments.join(', ')}, updated_at = NOW()
        WHERE user_id = $1 AND id = $2`,
      [userId, id, ...fields.map((field) => body[field])]
    );
    return readInjury(client, userId, id);
  });
}

export async function deleteInjury(
  userId: string,
  id: string,
  authenticatedUserId?: string
): Promise<boolean> {
  return withClient(userId, authenticatedUserId, async (client) => {
    const result = await client.query(
      'DELETE FROM injuries WHERE user_id = $1 AND id = $2',
      [userId, id]
    );
    return (result.rowCount ?? 0) > 0;
  });
}

/** Null when there is no such injury. */
export async function addInjuryCheckin(
  userId: string,
  injuryId: string,
  body: CreateInjuryCheckinBody,
  authenticatedUserId?: string
): Promise<InjuryCheckin | null> {
  return withClient(userId, authenticatedUserId, async (client) => {
    const injury = await readInjury(client, userId, injuryId);
    if (!injury) return null;
    if (injury.recovered_on !== null) throw new InjuryRecoveredError();
    if (body.exercise_entry_id) {
      const entry = await client.query(
        'SELECT 1 FROM exercise_entries WHERE user_id = $1 AND id = $2',
        [userId, body.exercise_entry_id]
      );
      if (entry.rows.length === 0) throw new InjuryEntryNotFoundError();
    }
    const result = await client.query<CheckinRow>(
      `INSERT INTO injury_checkins AS c
         (user_id, injury_id, moment, pain, entry_date, exercise_entry_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${CHECKIN_COLUMNS}`,
      [
        userId,
        injuryId,
        body.moment,
        body.pain,
        body.entry_date,
        body.exercise_entry_id ?? null,
      ]
    );
    return toCheckin(result.rows[0]!);
  });
}

export async function deleteInjuryCheckin(
  userId: string,
  injuryId: string,
  checkinId: string,
  authenticatedUserId?: string
): Promise<boolean> {
  return withClient(userId, authenticatedUserId, async (client) => {
    const result = await client.query(
      `DELETE FROM injury_checkins
        WHERE user_id = $1 AND injury_id = $2 AND id = $3`,
      [userId, injuryId, checkinId]
    );
    return (result.rowCount ?? 0) > 0;
  });
}
