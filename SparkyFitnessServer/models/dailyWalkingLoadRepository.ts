import type { DailyWalkingLoadKind } from '@workspace/shared';
import { withClient } from '../db/clientScope.js';

/** Which reader a saved load belongs to: the two pick a day's steps differently. */
export type WalkingLoadKind = DailyWalkingLoadKind;

export interface StoredWalkingLoad {
  /** YYYY-MM-DD. */
  day: string;
  load: number;
  /** Fingerprint of the steps and workouts the load was worked out from. */
  key: string;
}

/**
 * When each stored day of steps last changed, without reading the samples: one
 * entry per provider row, for telling whether a saved load is still right.
 */
export async function getStepRowVersions(
  userId: string,
  startDate: string,
  endDate: string
): Promise<Map<string, string[]>> {
  const { rows } = await withClient({ targetUserId: userId }, (client) =>
    client.query<{ day: string; source: string; version: string }>(
      `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day,
              source_provider AS source,
              EXTRACT(EPOCH FROM updated_at)::text AS version
       FROM health_metric_samples
       WHERE user_id = $1 AND metric = 'steps'
         AND entry_date BETWEEN $2 AND $3
       ORDER BY entry_date, source_provider`,
      [userId, startDate, endDate]
    )
  );
  const byDay = new Map<string, string[]>();
  for (const row of rows) {
    const version = `${row.source}@${row.version}`;
    const list = byDay.get(row.day);
    if (list) list.push(version);
    else byDay.set(row.day, [version]);
  }
  return byDay;
}

export async function getStoredWalkingLoads(
  userId: string,
  kind: WalkingLoadKind,
  startDate: string,
  endDate: string
): Promise<StoredWalkingLoad[]> {
  const { rows } = await withClient({ targetUserId: userId }, (client) =>
    client.query<StoredWalkingLoad>(
      `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day,
              walking_load AS load,
              inputs_key AS key
       FROM daily_walking_loads
       WHERE user_id = $1 AND kind = $2 AND entry_date BETWEEN $3 AND $4`,
      [userId, kind, startDate, endDate]
    )
  );
  return rows;
}

/** Saves the given days, in day order so two reads at once cannot deadlock. */
export async function saveWalkingLoads(
  userId: string,
  kind: WalkingLoadKind,
  loads: readonly StoredWalkingLoad[]
): Promise<void> {
  if (loads.length === 0) return;
  const ordered = [...loads].sort((a, b) => a.day.localeCompare(b.day));
  await withClient({ targetUserId: userId }, (client) =>
    client.query(
      `INSERT INTO daily_walking_loads
         (user_id, kind, entry_date, walking_load, inputs_key)
       SELECT $1, $2, d.day, d.load, d.key
       FROM UNNEST($3::date[], $4::float8[], $5::text[]) AS d(day, load, key)
       ORDER BY d.day
       ON CONFLICT (user_id, kind, entry_date) DO UPDATE
       SET walking_load = EXCLUDED.walking_load,
           inputs_key = EXCLUDED.inputs_key,
           updated_at = NOW()`,
      [
        userId,
        kind,
        ordered.map((row) => row.day),
        ordered.map((row) => row.load),
        ordered.map((row) => row.key),
      ]
    )
  );
}

/** Drops saved days whose steps are gone, such as after deleting synced data. */
export async function deleteWalkingLoads(
  userId: string,
  kind: WalkingLoadKind,
  days: readonly string[]
): Promise<void> {
  if (days.length === 0) return;
  await withClient({ targetUserId: userId }, (client) =>
    client.query(
      `DELETE FROM daily_walking_loads
       WHERE user_id = $1 AND kind = $2 AND entry_date = ANY($3::date[])`,
      [userId, kind, [...days]]
    )
  );
}
