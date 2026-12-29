import type { PoolClient } from 'pg';
import {
  INJURY_LIMITS,
  addDays,
  classifyActivitySport,
  injuryAreaHasSide,
  isPlannedEntryRow,
  startOfWeek,
  type CreateInjuryBody,
  type CreateInjuryCheckinBody,
  type Injury,
  type InjuryCheckin,
  type InjuryDetail,
  type InjuryTrainingWeek,
  type PlannedEntryRowInput,
  type UpdateInjuryBody,
} from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import {
  coveredByLinkedSyncSql,
  effectiveLinkSql,
  supersededSetsSql,
} from '../utils/exerciseLoadSql.js';
import {
  plannedEntryEditedSql,
  plannedSessionJsonSql,
} from '../utils/plannedEntrySql.js';

/** The change would leave a sided area without a side, or the reverse. */
export class InjurySideError extends Error {}
/** The recovery date is before the injury started. */
export class InjuryDatesError extends Error {}
/** A recovered injury takes no new ratings. */
export class InjuryRecoveredError extends Error {}
/** The day to rate is before the injury started. */
export class InjuryNotStartedError extends Error {}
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

/** What isPlannedEntryRow reads, so a plan row nobody started counts for nothing. */
const PLANNED_COLUMNS = `e.source, ${plannedEntryEditedSql('e')} AS edited,
  COALESCE((SELECT json_agg(json_build_object(
      'completed_at', ps.completed_at, 'started_at', ps.started_at))
    FROM exercise_entry_sets ps WHERE ps.exercise_entry_id = e.id),
    '[]'::json) AS sets,
  CASE WHEN epe.id IS NULL THEN NULL
    ELSE ${plannedSessionJsonSql('epe', 'e')} END AS session`;
const PLANNED_JOIN = `LEFT JOIN exercise_preset_entries epe
  ON epe.id = e.exercise_preset_entry_id AND epe.user_id = e.user_id`;

interface DistanceRow extends PlannedEntryRowInput {
  entry_date: string;
  exercise_name: string;
  category: string | null;
  notes: string | null;
  distance: number;
  link_id: string | null;
  covered: boolean | null;
}

const isRun = (row: DistanceRow) =>
  classifyActivitySport({
    exerciseName: row.exercise_name,
    category: row.category,
    notes: row.notes,
  }).sport === 'running';

/**
 * A run linked from two sources counts once: the supplying copy's distance,
 * and the pair is a run if either copy is named as one.
 */
function countLinkedRunsOnce(rows: DistanceRow[]): DistanceRow[] {
  const keyOf = (row: DistanceRow) => `${row.link_id}|${row.entry_date}`;
  const runs = new Map(
    rows
      .filter((row) => row.link_id && isRun(row))
      .map((row) => [keyOf(row), row])
  );
  return rows
    .filter((row) => !row.covered)
    .map((row) => {
      const run = row.link_id ? runs.get(keyOf(row)) : undefined;
      return run
        ? {
            ...row,
            exercise_name: run.exercise_name,
            category: run.category,
            notes: run.notes,
          }
        : row;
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

  const distance = await client.query<DistanceRow>(
    `SELECT to_char(e.entry_date, 'YYYY-MM-DD') AS entry_date,
            COALESCE(e.exercise_name, '') AS exercise_name, e.category,
            e.notes, e.distance::float8 AS distance,
            ${effectiveLinkSql('e')} AS link_id,
            ${coveredByLinkedSyncSql('e', 'distance')} AS covered,
            ${PLANNED_COLUMNS}
       FROM exercise_entries e
       ${PLANNED_JOIN}
      WHERE e.user_id = $1 AND e.entry_date BETWEEN $2 AND $3
        AND e.distance > 0
        AND e.modality IS DISTINCT FROM 'weight_distance'`,
    range
  );
  const sets = await client.query<
    PlannedEntryRowInput & { entry_date: string; set_count: number }
  >(
    `SELECT to_char(e.entry_date, 'YYYY-MM-DD') AS entry_date,
            COUNT(*)::int AS set_count,
            ${PLANNED_COLUMNS}
       FROM exercise_entry_sets s
       JOIN exercise_entries e ON e.id = s.exercise_entry_id
       ${PLANNED_JOIN}
      WHERE e.user_id = $1 AND e.entry_date BETWEEN $2 AND $3
        AND e.modality IN ('weight_reps', 'bodyweight_reps', 'reps_only')
        AND s.reps > 0
        AND NOT ${supersededSetsSql('e')}
      GROUP BY e.id, epe.id`,
    range
  );

  // Plan rows nobody started are not training done.
  const started = <T extends PlannedEntryRowInput>(rows: T[]): T[] =>
    rows.filter((row) => !isPlannedEntryRow(row));

  return starts.map((weekStart) => {
    const inWeek = (day: string) => startOfWeek(day, 1) === weekStart;
    const runKm = countLinkedRunsOnce(started(distance.rows))
      .filter((row) => inWeek(row.entry_date) && isRun(row))
      .reduce((total, row) => total + row.distance, 0);
    return {
      week_start: weekStart,
      run_km: Math.round(runKm * 100) / 100,
      lifting_sets: started(sets.rows)
        .filter((row) => inWeek(row.entry_date))
        .reduce((total, row) => total + row.set_count, 0),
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
    // One transaction with the row locked, so two edits cannot each pass the
    // area and side check against the old row and leave an invalid pair.
    await client.query('BEGIN');
    try {
      const locked = await client.query(
        'SELECT 1 FROM injuries WHERE user_id = $1 AND id = $2 FOR UPDATE',
        [userId, id]
      );
      if (locked.rows.length === 0) {
        await client.query('ROLLBACK');
        return null;
      }
      const current = (await readInjury(client, userId, id))!;
      const next = { ...current, ...body };
      if (injuryAreaHasSide(next.area) === (next.side === 'none')) {
        throw new InjurySideError();
      }
      if (next.recovered_on !== null && next.recovered_on < next.started_on) {
        throw new InjuryDatesError();
      }
      const fields = UPDATABLE.filter((field) => body[field] !== undefined);
      if (fields.length > 0) {
        // Column names come from UPDATABLE, never from the request.
        const assignments = fields.map((field, i) => `${field} = $${i + 3}`);
        await client.query(
          `UPDATE injuries SET ${assignments.join(', ')}, updated_at = NOW()
            WHERE user_id = $1 AND id = $2`,
          [userId, id, ...fields.map((field) => body[field])]
        );
      }
      const updated = await readInjury(client, userId, id);
      await client.query('COMMIT');
      return updated;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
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
    // The injury row is locked while it is checked and the rating inserted, so
    // a recovery cannot commit in between. Other ratings share the lock.
    await client.query('BEGIN');
    try {
      const locked = await client.query(
        'SELECT 1 FROM injuries WHERE user_id = $1 AND id = $2 FOR SHARE',
        [userId, injuryId]
      );
      if (locked.rows.length === 0) {
        await client.query('ROLLBACK');
        return null;
      }
      const injury = (await readInjury(client, userId, injuryId))!;
      if (injury.recovered_on !== null) throw new InjuryRecoveredError();
      if (body.entry_date < injury.started_on) {
        throw new InjuryNotStartedError();
      }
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
      await client.query('COMMIT');
      return toCheckin(result.rows[0]!);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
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
