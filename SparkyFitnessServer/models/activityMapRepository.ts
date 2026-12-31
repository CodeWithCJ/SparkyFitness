import type {
  ActivityMapQuery,
  ActivitySport,
  ExerciseEntryMapLinesInitializer,
  GpsTrackPoint,
} from '@workspace/shared';
import { ACTIVITY_MAP_PAGE_SIZE } from '@workspace/shared';
import { coveredByLinkedSyncSql } from '../utils/exerciseLoadSql.js';

/** The one method used here, so a pooled or a scoped client both fit. */
export interface ActivityMapDb {
  query(
    text: string,
    values?: unknown[]
  ): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

/**
 * Entries with a track, and what their line was worked out from: the track,
 * and the entry and provider record that decide the sport. Never reads the
 * large columns, so it is cheap over a whole history.
 */
const TRACKS_SQL = `
  FROM public.exercise_entry_gps_points g
  JOIN public.exercise_entries ee ON ee.id = g.exercise_entry_id
  LEFT JOIN public.exercises x ON x.id = ee.exercise_id
  LEFT JOIN LATERAL (
    SELECT provider_name, detail_data, updated_at
    FROM public.exercise_entry_activity_details
    WHERE exercise_entry_id = ee.id
    ORDER BY CASE WHEN detail_type LIKE '%activity_data%' THEN 0 ELSE 1 END
    LIMIT 1
  ) d ON TRUE
  LEFT JOIN public.exercise_entry_map_lines m ON m.exercise_entry_id = ee.id
  CROSS JOIN LATERAL (
    SELECT CONCAT_WS(':',
      EXTRACT(EPOCH FROM g.updated_at), pg_column_size(g.points),
      EXTRACT(EPOCH FROM ee.updated_at), EXTRACT(EPOCH FROM d.updated_at),
      ee.exercise_name
    ) AS track_revision
  ) r
  WHERE ($1::uuid IS NULL OR ee.user_id = $1)
    AND m.track_revision IS DISTINCT FROM r.track_revision
    AND NOT (ee.id = ANY($2::uuid[]))`;

export interface StaleTrack {
  id: string;
  userId: string;
  exerciseName: string | null;
  category: string | null;
  notes: string | null;
  providerName: string | null;
  detailData: unknown;
  exerciseSourceId: string | null;
  points: GpsTrackPoint[];
  trackRevision: string;
}

const text = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value);

/**
 * Tracks whose line is missing or out of date, newest first. The revision is
 * read with the points, so a line is never saved under another track's.
 */
export async function getStaleTracks(
  db: ActivityMapDb,
  userId: string | null,
  skipIds: readonly string[],
  limit: number
): Promise<StaleTrack[]> {
  const { rows } = await db.query(
    `SELECT ee.id, ee.user_id, ee.exercise_name, ee.category, ee.notes,
            d.provider_name, d.detail_data, x.source_id AS exercise_source_id,
            g.points, r.track_revision
     ${TRACKS_SQL}
     ORDER BY ee.entry_date DESC, ee.id DESC
     LIMIT $3`,
    [userId, skipIds, limit]
  );
  return rows.map((row) => ({
    id: String(row.id),
    userId: String(row.user_id),
    exerciseName: text(row.exercise_name),
    category: text(row.category),
    notes: text(row.notes),
    providerName: text(row.provider_name),
    detailData: row.detail_data,
    exerciseSourceId: text(row.exercise_source_id),
    points: Array.isArray(row.points) ? (row.points as GpsTrackPoint[]) : [],
    trackRevision: String(row.track_revision),
  }));
}

export async function countStaleTracks(
  db: ActivityMapDb,
  userId: string,
  skipIds: readonly string[]
): Promise<number> {
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS count ${TRACKS_SQL}`,
    [userId, skipIds]
  );
  return Number(rows[0]?.count ?? 0);
}

export async function saveMapLines(
  db: ActivityMapDb,
  row: ExerciseEntryMapLinesInitializer
): Promise<void> {
  await db.query(
    `INSERT INTO public.exercise_entry_map_lines
       (exercise_entry_id, user_id, sport, lines, distance_meters, track_revision)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (exercise_entry_id) DO UPDATE SET
       sport = EXCLUDED.sport,
       lines = EXCLUDED.lines,
       distance_meters = EXCLUDED.distance_meters,
       track_revision = EXCLUDED.track_revision,
       updated_at = NOW()`,
    [
      row.exercise_entry_id,
      row.user_id,
      row.sport,
      row.lines,
      row.distance_meters,
      row.track_revision,
    ]
  );
}

export interface MapLineRow {
  id: string;
  entryDate: string;
  name: string | null;
  sport: ActivitySport;
  source: string | null;
  distanceKm: number;
  lines: string[];
}

/**
 * One page of a person's lines, newest first, with one row more than the page
 * when there is another. A run recorded by two linked sources is drawn once,
 * from the side that supplies the route (`coveredByLinkedSyncSql`).
 */
export async function getMapLinesPage(
  db: ActivityMapDb,
  userId: string,
  { from, to, sport, cursor }: ActivityMapQuery
): Promise<MapLineRow[]> {
  const [cursorDay, cursorId] = cursor ? cursor.split('_') : [null, null];
  const { rows } = await db.query(
    `SELECT ee.id, TO_CHAR(ee.entry_date, 'YYYY-MM-DD') AS entry_date,
            ee.exercise_name, ee.source, m.sport, m.lines,
            COALESCE(NULLIF(ee.distance, 0)::float8, m.distance_meters / 1000)
              AS distance_km
     FROM public.exercise_entry_map_lines m
     JOIN public.exercise_entries ee ON ee.id = m.exercise_entry_id
     WHERE m.user_id = $1
       AND ee.user_id = $1
       AND CARDINALITY(m.lines) > 0
       AND ($2::date IS NULL OR ee.entry_date >= $2)
       AND ($3::date IS NULL OR ee.entry_date <= $3)
       AND ($4::text IS NULL OR m.sport = $4)
       AND ($5::date IS NULL OR (ee.entry_date, ee.id) < ($5::date, $6::uuid))
       AND NOT ${coveredByLinkedSyncSql(
         'ee',
         'distance',
         (linked) => `EXISTS (
           SELECT 1 FROM public.exercise_entry_map_lines linked_line
           WHERE linked_line.exercise_entry_id = ${linked}.id
             AND CARDINALITY(linked_line.lines) > 0)`,
         // Having a line is what matters here, not a stored distance.
         () => '1'
       )}
     ORDER BY ee.entry_date DESC, ee.id DESC
     LIMIT ${ACTIVITY_MAP_PAGE_SIZE + 1}`,
    [
      userId,
      from ?? null,
      to ?? null,
      sport ?? null,
      cursorDay ?? null,
      cursorId ?? null,
    ]
  );
  return rows.map((row) => ({
    id: String(row.id),
    entryDate: String(row.entry_date),
    name: text(row.exercise_name),
    sport: row.sport as ActivitySport,
    source: text(row.source),
    distanceKm: Number(row.distance_km),
    lines: row.lines as string[],
  }));
}
