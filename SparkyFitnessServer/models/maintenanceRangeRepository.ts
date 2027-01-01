import { isPlannedEntryRow } from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import { plannedEntryEditedSql } from '../utils/plannedEntrySql.js';
import type { PoolClient } from 'pg';

export interface StoredMaintenanceRange {
  lowKg: number | null;
  highKg: number | null;
  startedOn: string | null;
  dismissedOn: string | null;
  dismissedTrendKg: number | null;
  goalKg: number | null;
}

async function withUserClient<T>(
  userId: string,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getClient(userId);
  try {
    return await work(client);
  } finally {
    client.release();
  }
}

const numberOrNull = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value);

async function getStored(userId: string): Promise<StoredMaintenanceRange> {
  return withUserClient(userId, async (client) => {
    const result = await client.query(
      `SELECT maintenance_low_kg, maintenance_high_kg,
              TO_CHAR(maintenance_started_on, 'YYYY-MM-DD') AS started_on,
              TO_CHAR(maintenance_dismissed_on, 'YYYY-MM-DD') AS dismissed_on,
              maintenance_dismissed_trend_kg, target_weight
         FROM onboarding_data WHERE user_id = $1`,
      [userId]
    );
    const row = result.rows[0];
    return {
      lowKg: numberOrNull(row?.maintenance_low_kg),
      highKg: numberOrNull(row?.maintenance_high_kg),
      startedOn: row?.started_on ?? null,
      dismissedOn: row?.dismissed_on ?? null,
      dismissedTrendKg: numberOrNull(row?.maintenance_dismissed_trend_kg),
      goalKg: numberOrNull(row?.target_weight),
    };
  });
}

/** Saves a range, or (null) that the person said no. Clears any "Not now". */
async function saveRange(
  userId: string,
  range: { lowKg: number; highKg: number } | null,
  today: string
): Promise<void> {
  await withUserClient(userId, (client) =>
    client.query(
      `INSERT INTO onboarding_data (user_id, maintenance_low_kg,
         maintenance_high_kg, maintenance_started_on, maintenance_dismissed_on)
       VALUES ($1, $2::numeric, $3::numeric, $4::date, $5::date)
       ON CONFLICT (user_id) DO UPDATE SET
         maintenance_low_kg = EXCLUDED.maintenance_low_kg,
         maintenance_high_kg = EXCLUDED.maintenance_high_kg,
         maintenance_started_on = EXCLUDED.maintenance_started_on,
         maintenance_dismissed_on = EXCLUDED.maintenance_dismissed_on,
         maintenance_dismissed_trend_kg = NULL`,
      [
        userId,
        range?.lowKg ?? null,
        range?.highKg ?? null,
        range ? today : null,
        range ? null : today,
      ]
    )
  );
}

async function saveDismissal(
  userId: string,
  today: string,
  trendKg: number
): Promise<void> {
  await withUserClient(userId, (client) =>
    client.query(
      `UPDATE onboarding_data
          SET maintenance_dismissed_on = $2::date,
              maintenance_dismissed_trend_kg = $3::numeric
        WHERE user_id = $1`,
      [userId, today, trendKg]
    )
  );
}

/** What decides whether a heads-up is appropriate at all. */
async function getSafetyFacts(userId: string, today: string) {
  return withUserClient(userId, async (client) => {
    const height = await client.query(
      `SELECT height FROM check_in_measurements
        WHERE user_id = $1 AND height > 0 AND entry_date <= $2
        ORDER BY entry_date DESC LIMIT 1`,
      [userId, today]
    );
    const bodyFat = await client.query(
      `SELECT TO_CHAR(entry_date, 'YYYY-MM-DD') AS date, body_fat_percentage
         FROM check_in_measurements
        WHERE user_id = $1 AND body_fat_percentage > 0
          AND entry_date BETWEEN ($2::date - 90) AND $2::date`,
      [userId, today]
    );
    const pregnancy = await client.query(
      `SELECT BOOL_OR(status = 'active') AS pregnant,
              TO_CHAR(MAX(ended_on) FILTER (WHERE status <> 'active'),
                      'YYYY-MM-DD') AS ended_on
         FROM pregnancies
        WHERE user_id = $1
          AND (status = 'active' OR ended_on > ($2::date - 365))`,
      [userId, today]
    );
    const medicine = await client.query(
      `SELECT COALESCE(BOOL_OR(NOT is_active), FALSE)
              AND NOT COALESCE(BOOL_OR(is_active), FALSE) AS stopped
         FROM medications WHERE user_id = $1 AND is_glp1`,
      [userId]
    );
    return {
      heightCm: numberOrNull(height.rows[0]?.height),
      bodyFat: bodyFat.rows.map(
        (row: { date: string; body_fat_percentage: string | number }) => ({
          date: row.date,
          percent: Number(row.body_fat_percentage),
        })
      ),
      pregnant: pregnancy.rows[0]?.pregnant === true,
      pregnancyEndedOn: (pregnancy.rows[0]?.ended_on as string | null) ?? null,
      stoppedMedicine: medicine.rows[0]?.stopped === true,
    };
  });
}

/** Average steps and days with a workout between two days, inclusive. */
async function getActivity(userId: string, start: string, end: string) {
  return withUserClient(userId, async (client) => {
    const steps = await client.query(
      `SELECT ROUND(AVG(steps))::int AS steps FROM check_in_measurements
        WHERE user_id = $1 AND steps > 0 AND entry_date BETWEEN $2 AND $3`,
      [userId, start, end]
    );
    // A prefilled plan row the person never started is not a workout.
    const workouts = await client.query(
      `SELECT TO_CHAR(ee.entry_date, 'YYYY-MM-DD') AS day, ee.source,
              ${plannedEntryEditedSql('ee')} AS edited,
              COALESCE((
                SELECT json_agg(json_build_object(
                         'completed_at', s.completed_at,
                         'started_at', s.started_at))
                  FROM exercise_entry_sets s
                 WHERE s.exercise_entry_id = ee.id), '[]'::json) AS sets
         FROM exercise_entries ee
        WHERE ee.user_id = $1 AND ee.entry_date BETWEEN $2 AND $3
          AND COALESCE(ee.exercise_name, '') <> 'Active Calories'`,
      [userId, start, end]
    );
    const days = new Set<string>();
    for (const row of workouts.rows) {
      if (!isPlannedEntryRow(row)) days.add(row.day);
    }
    return {
      averageSteps: numberOrNull(steps.rows[0]?.steps),
      workoutDays: days.size,
    };
  });
}

export default {
  getStored,
  saveRange,
  saveDismissal,
  getSafetyFacts,
  getActivity,
};
