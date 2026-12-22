import { getClient } from '../db/poolManager.js';
import {
  bodyWeightJoinSql,
  coveredByLinkedSyncSql,
  setVolumeSql,
  workoutSessionKeySql,
} from '../utils/exerciseLoadSql.js';
import { standaloneCaffeineSql } from '../utils/standaloneCaffeineSql.js';

/** A diary entry that is a workout: not a device's calorie summary. */
const WORKOUT_ENTRIES = `
  SELECT ee.entry_date,
         ee.exercise_name,
         ${workoutSessionKeySql('ee')} AS workout_id,
         CASE WHEN ${coveredByLinkedSyncSql('ee', 'duration_minutes')} THEN 0
         ELSE COALESCE(
           NULLIF(ee.duration_minutes, 0),
           (SELECT SUM(COALESCE(s.duration, 0)) / 60.0
              FROM exercise_entry_sets s
             WHERE s.exercise_entry_id = ee.id),
           0
         ) END AS duration_minutes
    FROM exercise_entries ee
   WHERE ee.user_id = $1
     AND ee.entry_date BETWEEN $2 AND $3
     AND ee.exercise_name IS DISTINCT FROM 'Active Calories'`;

export interface YearInReviewRows {
  months: { month: number; workouts: number; minutes: number }[];
  trainedDays: string[];
  topExercises: { name: string; days: number }[];
  totalVolumeKg: number;
  totalDistanceKm: number;
  foodDays: number;
  topFoods: { name: string; days: number }[];
  totalSteps: number | null;
  averageSleepSeconds: number | null;
}

/** One year's totals, aggregated in the database. */
async function getYearInReviewRows(
  userId: string,
  startDate: string,
  endDate: string
): Promise<YearInReviewRows> {
  const client = await getClient(userId);
  const params = [userId, startDate, endDate];
  try {
    const months = await client.query(
      `SELECT EXTRACT(MONTH FROM entry_date)::int AS month,
              COUNT(DISTINCT workout_id)::int AS workouts,
              COALESCE(SUM(duration_minutes), 0)::float8 AS minutes
         FROM (${WORKOUT_ENTRIES}) w
        GROUP BY 1`,
      params
    );
    const trainedDays = await client.query(
      `SELECT DISTINCT TO_CHAR(entry_date, 'YYYY-MM-DD') AS day
         FROM (${WORKOUT_ENTRIES}) w
        ORDER BY day`,
      params
    );
    const topExercises = await client.query(
      `SELECT exercise_name AS name, COUNT(DISTINCT entry_date)::int AS days
         FROM (${WORKOUT_ENTRIES}) w
        WHERE exercise_name IS NOT NULL
        GROUP BY exercise_name
        ORDER BY days DESC, name ASC
        LIMIT 3`,
      params
    );
    const volume = await client.query(
      `SELECT COALESCE(SUM(${setVolumeSql('e', 's')}), 0)::float8 AS total
         FROM exercise_entry_sets s
         JOIN exercise_entries e ON s.exercise_entry_id = e.id
         ${bodyWeightJoinSql('e')}
        WHERE e.user_id = $1 AND e.entry_date BETWEEN $2 AND $3
          AND e.exercise_name IS DISTINCT FROM 'Active Calories'`,
      params
    );
    // A carried weight's distance is not distance travelled, and a logged
    // workout already counted by its linked watch recording counts once.
    const distance = await client.query(
      `SELECT COALESCE(SUM(e.distance), 0)::float8 AS total
         FROM exercise_entries e
        WHERE e.user_id = $1 AND e.entry_date BETWEEN $2 AND $3
          AND e.exercise_name IS DISTINCT FROM 'Active Calories'
          AND e.modality IS DISTINCT FROM 'weight_distance'
          AND NOT ${coveredByLinkedSyncSql('e', 'distance')}`,
      params
    );
    const topFoods = await client.query(
      `SELECT food_name AS name, COUNT(DISTINCT entry_date)::int AS days
         FROM food_entries
        WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
          AND food_name IS NOT NULL
          AND NOT ${standaloneCaffeineSql('food_entries')}
        GROUP BY food_name
        ORDER BY days DESC, name ASC
        LIMIT 3`,
      params
    );
    const food = await client.query(
      `SELECT COUNT(DISTINCT entry_date)::int AS days
         FROM food_entries
        WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
          AND NOT ${standaloneCaffeineSql('food_entries')}`,
      params
    );
    const steps = await client.query(
      `SELECT SUM(steps)::float8 AS total
         FROM (SELECT MAX(steps) AS steps
                 FROM check_in_measurements
                WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
                  AND steps > 0
                GROUP BY entry_date) d`,
      params
    );
    // The longest entry of a day is that night's sleep, so naps do not pull
    // the average down.
    const sleep = await client.query(
      `SELECT AVG(seconds)::float8 AS average
         FROM (SELECT MAX(COALESCE(NULLIF(time_asleep_in_seconds, 0),
                                   duration_in_seconds)) AS seconds
                 FROM sleep_entries
                WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
                GROUP BY entry_date) d
        WHERE seconds > 0`,
      params
    );
    return {
      months: months.rows,
      trainedDays: trainedDays.rows.map((row: { day: string }) => row.day),
      topExercises: topExercises.rows,
      totalVolumeKg: volume.rows[0]?.total ?? 0,
      totalDistanceKm: distance.rows[0]?.total ?? 0,
      foodDays: food.rows[0]?.days ?? 0,
      topFoods: topFoods.rows,
      totalSteps: steps.rows[0]?.total ?? null,
      averageSleepSeconds: sleep.rows[0]?.average ?? null,
    };
  } finally {
    client.release();
  }
}

export default { getYearInReviewRows };
