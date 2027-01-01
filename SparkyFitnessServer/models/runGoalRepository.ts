import { classifyActivitySport } from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import type { Client } from './runProgramRepository.js';
import type {
  RunGoalEntry,
  RunGoals,
  UpsertRunGoalsBody,
} from '@workspace/shared';
import {
  coveredByLinkedSyncSql,
  effectiveLinkSql,
} from '../utils/exerciseLoadSql.js';
import { splitClockLegPredicateSql } from '../utils/splitClockLegs.js';

/** The dates as YYYY-MM-DD text: the driver would turn a DATE into a JS Date. */
const SELECT_GOALS = `SELECT g.weekly_distance_km, g.updated_at, r.name AS race_name,
  r.distance_km AS race_distance_km,
  to_char(r.race_date, 'YYYY-MM-DD') AS race_day
  FROM run_goals g LEFT JOIN races r ON r.id = g.race_id
 WHERE g.user_id = $1`;

/** Thrown when a race name or distance would be left without a race day. */
export class InvalidRunGoalsError extends Error {}

/**
 * Apps that show miles send a distance rounded to 0.1 mi, so a change smaller
 * than this is that rounding, not an edit of the official distance.
 */
const ROUNDING_KM = 0.09;

function mapRow(row: Record<string, unknown>): RunGoals {
  return {
    weekly_distance_km:
      row.weekly_distance_km === null ? null : Number(row.weekly_distance_km),
    race_name: row.race_name ? String(row.race_name) : null,
    race_date: row.race_day ? String(row.race_day) : null,
    // Two decimals, as this answer has always given; the log keeps three.
    race_distance_km:
      row.race_distance_km === null
        ? null
        : Math.round(Number(row.race_distance_km) * 100) / 100,
    updated_at: new Date(row.updated_at as string).toISOString(),
  };
}

export async function getRunGoals(
  userId: string,
  authenticatedUserId?: string
): Promise<RunGoals | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(SELECT_GOALS, [userId]);
    return result.rows[0] ? mapRow(result.rows[0]) : null;
  } finally {
    client.release();
  }
}

interface CountdownRace {
  id: string;
  day: string;
  name: string | null;
  distance: string | null;
  /** Holds something the race log added, so it is never removed for the person. */
  kept: boolean;
  /** Has an official result, so it is a race that was run. */
  finished: boolean;
}

const COUNTDOWN_COLUMNS = `id, to_char(race_date, 'YYYY-MM-DD') AS day, name,
  distance_km AS distance,
  (official_seconds IS NOT NULL OR goal_seconds IS NOT NULL OR notes IS NOT NULL
   OR place IS NOT NULL OR category IS NOT NULL
   OR exercise_entry_id IS NOT NULL) AS kept,
  official_seconds IS NOT NULL AS finished`;

export interface RaceChangeOptions {
  /** Today in the person's timezone. */
  today: string;
  /** A different day means a different race, not the same one postponed. */
  newDayIsNewRace?: boolean;
}

/**
 * Changes the race the goals count down to. A race that has been run is never
 * rewritten into the next one: it stays in the log and the countdown moves on.
 */
async function applyRaceChange(
  client: Client,
  userId: string,
  body: UpsertRunGoalsBody,
  { today, newDayIsNewRace = false }: RaceChangeOptions
): Promise<void> {
  const found = await client.query(
    `SELECT ${COUNTDOWN_COLUMNS} FROM races
      WHERE user_id = $1
        AND id = (SELECT race_id FROM run_goals WHERE user_id = $1)
        FOR UPDATE`,
    [userId]
  );
  const current = (found.rows[0] as CountdownRace | undefined) ?? null;
  const day =
    body.race_date !== undefined ? body.race_date : (current?.day ?? null);

  if (day === null) {
    if (body.race_name || body.race_distance_km) {
      throw new InvalidRunGoalsError(
        'A race name or distance needs a race day.'
      );
    }
    if (!current || body.race_date === undefined) return;
    await client.query(
      'UPDATE run_goals SET race_id = NULL WHERE user_id = $1',
      [userId]
    );
    // Only the countdown moves on: the race stays in the log.
    return;
  }

  const movesOn =
    current !== null &&
    current.day !== day &&
    (newDayIsNewRace ||
      ((current.day < today || current.finished) && day >= today));
  let target = current?.day === day ? current : null;
  if (!target) {
    // A race already logged on that day is the one meant.
    const logged = await client.query(
      `SELECT ${COUNTDOWN_COLUMNS} FROM races
        WHERE user_id = $1 AND race_date = $2 AND official_seconds IS NULL
        ORDER BY created_at LIMIT 1`,
      [userId, day]
    );
    target = (logged.rows[0] as CountdownRace | undefined) ?? null;
  }
  // No race on that day yet: the same race moved, unless it is a new one.
  if (!target && !movesOn) target = current;

  // Another race was picked: what still matches the old countdown was not
  // edited, so it must not overwrite the picked race's own name or distance.
  const switched = !!target && !!current && target.id !== current.id;
  let name = body.race_name;
  if (switched && name !== undefined && name === current?.name) {
    name = undefined;
  }
  let distance = body.race_distance_km;
  const sameAs = (kept: string | null | undefined) =>
    !!distance && !!kept && Math.abs(distance - Number(kept)) < ROUNDING_KM;
  if (sameAs(target?.distance) || (switched && sameAs(current?.distance))) {
    distance = undefined;
  }
  // The old countdown had no distance, so a blank one is no edit either.
  if (switched && distance === null && !current?.distance) {
    distance = undefined;
  }

  let raceId: string;
  if (target) {
    raceId = target.id;
    await client.query(
      `UPDATE races SET
         race_date = $3,
         name = CASE WHEN $4::boolean THEN $5 ELSE name END,
         distance_km = CASE WHEN $6::boolean THEN $7 ELSE distance_km END,
         updated_at = NOW()
       WHERE id = $1 AND user_id = $2`,
      [
        raceId,
        userId,
        day,
        name !== undefined,
        name ?? null,
        distance !== undefined,
        distance ?? null,
      ]
    );
  } else {
    const inserted = await client.query(
      `INSERT INTO races (user_id, race_date, name, distance_km)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [userId, day, body.race_name ?? null, body.race_distance_km ?? null]
    );
    raceId = inserted.rows[0].id as string;
  }
  await client.query('UPDATE run_goals SET race_id = $2 WHERE user_id = $1', [
    userId,
    raceId,
  ]);
}

/**
 * Creates the person's goals or changes the fields sent; null clears one. The
 * caller holds a transaction.
 */
export async function upsertRunGoalsWith(
  client: Client,
  userId: string,
  body: UpsertRunGoalsBody,
  options: RaceChangeOptions
): Promise<RunGoals> {
  // A row to lock, so two saves cannot both make a race.
  await client.query(
    `INSERT INTO run_goals (user_id) VALUES ($1)
     ON CONFLICT ON CONSTRAINT uq_run_goals_user DO NOTHING`,
    [userId]
  );
  await client.query(
    `UPDATE run_goals SET
       weekly_distance_km = CASE WHEN $2::boolean THEN $3
                                 ELSE weekly_distance_km END,
       updated_at = NOW()
     WHERE user_id = $1`,
    [
      userId,
      body.weekly_distance_km !== undefined,
      body.weekly_distance_km ?? null,
    ]
  );
  if (
    body.race_name !== undefined ||
    body.race_date !== undefined ||
    body.race_distance_km !== undefined
  ) {
    await applyRaceChange(client, userId, body, options);
  }
  const result = await client.query(SELECT_GOALS, [userId]);
  return mapRow(result.rows[0]);
}

export async function upsertRunGoals(
  userId: string,
  body: UpsertRunGoalsBody,
  today: string,
  authenticatedUserId?: string
): Promise<RunGoals> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query('BEGIN');
    const goals = await upsertRunGoalsWith(client, userId, body, { today });
    await client.query('COMMIT');
    return goals;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

interface DistanceRow {
  id: string;
  duration_minutes: string | number | null;
  day: string;
  exercise_name: string | null;
  category: string | null;
  notes: string | null;
  distance: string | number;
  link_id: string | null;
  covered: boolean | null;
  race_key: string | null;
}

const isRun = (row: DistanceRow) =>
  classifyActivitySport({
    exerciseName: row.exercise_name,
    category: row.category,
    notes: row.notes,
  }).sport === 'running';

/**
 * One run linked from two sources counts once: the supplying copy's distance,
 * and the pair is a run if either copy is named as one.
 */
function countLinkedRunsOnce(rows: DistanceRow[]): DistanceRow[] {
  const keyOf = (row: DistanceRow) => `${row.link_id}|${row.day}`;
  const runNames = new Map(
    rows
      .filter((row) => row.link_id && isRun(row))
      .map((row) => [keyOf(row), row])
  );
  return rows
    .filter((row) => !row.covered)
    .map((row) => {
      const run = row.link_id ? runNames.get(keyOf(row)) : undefined;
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

export type DistanceEntry = RunGoalEntry & {
  id: string;
  distanceKm: number;
  durationMinutes: number | null;
};

/**
 * Logged entries with a distance between two days, newest first. Sport is not
 * stored on an entry, so the caller classifies each one from its name.
 */
export async function getEntriesWithDistance(
  userId: string,
  startDay: string,
  endDay: string,
  authenticatedUserId?: string
): Promise<DistanceEntry[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT id, duration_minutes,
              to_char(entry_date, 'YYYY-MM-DD') AS day, exercise_name,
              category, notes, distance,
              ${effectiveLinkSql('exercise_entries')} AS link_id,
              ${coveredByLinkedSyncSql('exercise_entries', 'distance')} AS covered,
              CASE WHEN ${splitClockLegPredicateSql('exercise_entries')}
                   THEN exercise_preset_entry_id::text END AS race_key
         FROM exercise_entries
        WHERE user_id = $1
          AND entry_date BETWEEN $2 AND $3
          AND distance > 0
          AND exercise_name IS DISTINCT FROM 'Active Calories'
        ORDER BY entry_date DESC`,
      [userId, startDay, endDay]
    );
    return countLinkedRunsOnce(result.rows as DistanceRow[]).map((row) => ({
      id: row.id,
      durationMinutes:
        row.duration_minutes === null ? null : Number(row.duration_minutes),
      day: row.day,
      exerciseName: row.exercise_name,
      category: row.category,
      notes: row.notes,
      distanceKm: Number(row.distance),
      raceKey: row.race_key,
    }));
  } finally {
    client.release();
  }
}
