import { getClient } from '../db/poolManager.js';
import { WEIGHT_SOURCE_SQL } from './measurementSourceRepository.js';
import { DAILY_MOOD_VALUE_SQL } from './moodRepository.js';
import { MAIN_SLEEP_ORDER_SQL } from './sleepRepository.js';
import {
  countedSessionHavingSql,
  countedSessionsSql,
  workoutEntryPredicateSql,
  workoutSessionKeySql,
} from '../utils/exerciseLoadSql.js';
import { standaloneCaffeineSql } from '../utils/standaloneCaffeineSql.js';

// Aggregate queries backing the chatbot coach tools (sparky_get_health_summary,
// sparky_analyze_trends, sparky_get_30day_trends, sparky_detect_patterns,
// sparky_generate_coaching_plan). Trend math and pattern classification live in
// ai/tools/coachTools.ts; this file only holds the SQL.
//
// Snapshot nutrient columns on food_entries are stored unscaled (per serving),
// so totals scale by quantity / serving_size.

// Food entry count for the health summary. Its nutrition totals and daily
// averages come from reportRepository.getDailyNutritionTotalsRange instead, the
// per-day source sparky_get_nutrition_summary uses (supplement doses included),
// so the two tools agree for the same range.
async function getNutritionAggregates(
  userId: string,
  startDate: string,
  endDate: string
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT COUNT(*)::int AS entry_count
       FROM food_entries
       WHERE user_id = $1 AND entry_date >= $2 AND entry_date <= $3
         AND NOT ${standaloneCaffeineSql('food_entries')}`,
      [userId, startDate, endDate]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}

async function getExerciseAggregates(
  userId: string,
  startDate: string,
  endDate: string
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT
        COALESCE(SUM(COALESCE(calories_applied, calories_burned)), 0)::numeric AS total_calories_burned,
        (SELECT COUNT(*) FROM (${countedSessionsSql(
          'e.user_id = $1 AND e.entry_date >= $2 AND e.entry_date <= $3'
        )}) sessions)::int AS workout_count
       FROM exercise_entries
       WHERE user_id = $1 AND entry_date >= $2 AND entry_date <= $3`,
      [userId, startDate, endDate]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}

async function getLatestWeightInRange(
  userId: string,
  startDate: string,
  endDate: string
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT weight, entry_date
       FROM check_in_measurements
       WHERE user_id = $1 AND weight IS NOT NULL AND entry_date >= $2 AND entry_date <= $3
       ORDER BY entry_date DESC
       LIMIT 1`,
      [userId, startDate, endDate]
    );
    return result.rows[0] || null;
  } finally {
    client.release();
  }
}

async function getWaterIntakeTotal(
  userId: string,
  startDate: string,
  endDate: string
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT COALESCE(SUM(water_ml), 0)::numeric AS total_water
       FROM water_intake
       WHERE user_id = $1 AND entry_date >= $2 AND entry_date <= $3`,
      [userId, startDate, endDate]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}

// Trailing windows anchor on `today`, the caller's user-timezone day string,
// and cover exactly `days` days ending on it: planned (future-dated) entries
// are not counted.
async function getWeightSeries(userId: string, days: number, today: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT weight, entry_date, ${WEIGHT_SOURCE_SQL}
       FROM check_in_measurements
       WHERE user_id = $1 AND weight IS NOT NULL AND entry_date > ($3::date - $2::int) AND entry_date <= $3::date
       ORDER BY entry_date ASC`,
      [userId, days, today]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

async function getDailyCalorieSeries(
  userId: string,
  days: number,
  today: string
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT entry_date, SUM(calories * quantity / NULLIF(serving_size, 0))::numeric AS daily_calories
       FROM food_entries
       WHERE user_id = $1 AND entry_date > ($3::date - $2::int) AND entry_date <= $3::date
         AND NOT ${standaloneCaffeineSql('food_entries')}
       GROUP BY entry_date
       ORDER BY entry_date ASC`,
      [userId, days, today]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

async function get30DayFoodAggregates(userId: string, endDate: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT
        COUNT(DISTINCT entry_date)::int AS days_logged,
        COALESCE(AVG(daily_cal), 0)::numeric AS avg_daily_calories,
        COALESCE(AVG(daily_protein), 0)::numeric AS avg_daily_protein
       FROM (
         SELECT entry_date,
                SUM(calories * quantity / NULLIF(serving_size, 0)) AS daily_cal,
                SUM(protein * quantity / NULLIF(serving_size, 0)) AS daily_protein
         FROM food_entries
         WHERE user_id = $1 AND entry_date > ($2::date - INTERVAL '30 days') AND entry_date <= $2::date
           AND NOT ${standaloneCaffeineSql('food_entries')}
         GROUP BY entry_date
       ) sub`,
      [userId, endDate]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}

async function get30DayExerciseAggregates(userId: string, endDate: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `WITH sessions AS (${countedSessionsSql(
        "e.user_id = $1 AND e.entry_date > ($2::date - INTERVAL '30 days') AND e.entry_date <= $2::date"
      )})
       SELECT
        (SELECT COUNT(*) FROM sessions)::int AS total_workouts,
        (SELECT COUNT(DISTINCT entry_date) FROM sessions)::int AS active_days,
        COALESCE(SUM(COALESCE(calories_applied, calories_burned)), 0)::numeric AS total_calories_burned
       FROM exercise_entries
       WHERE user_id = $1 AND entry_date > ($2::date - INTERVAL '30 days') AND entry_date <= $2::date`,
      [userId, endDate]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}

async function get30DayMoodAggregates(userId: string, endDate: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `WITH daily_mood AS (
        SELECT entry_date, ${DAILY_MOOD_VALUE_SQL} AS mood_value
        FROM mood_entries
        WHERE user_id = $1 AND entry_date > ($2::date - INTERVAL '30 days') AND entry_date <= $2::date
        GROUP BY entry_date
        HAVING ${DAILY_MOOD_VALUE_SQL} IS NOT NULL
      )
      SELECT
        COUNT(*)::int AS entries,
        COALESCE(AVG(mood_value), 0)::numeric AS avg_mood
      FROM daily_mood`,
      [userId, endDate]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}

async function get30DaySleepAggregates(userId: string, endDate: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT
        COUNT(*)::int AS entries,
        COALESCE(AVG(duration_in_seconds), 0)::numeric AS avg_duration_seconds,
        COALESCE(AVG(sleep_score), 0)::numeric AS avg_sleep_score
       FROM (
         SELECT DISTINCT ON (entry_date) duration_in_seconds, COALESCE(NULLIF(sleep_score, 0), sparky_sleep_score) AS sleep_score
         FROM sleep_entries
         WHERE user_id = $1 AND entry_date > ($2::date - INTERVAL '30 days') AND entry_date <= $2::date
         ORDER BY ${MAIN_SLEEP_ORDER_SQL}
       ) main_sleep`,
      [userId, endDate]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}

async function get30DayWeightSeries(userId: string, endDate: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT weight, entry_date, ${WEIGHT_SOURCE_SQL}
       FROM check_in_measurements
       WHERE user_id = $1 AND weight IS NOT NULL AND entry_date > ($2::date - INTERVAL '30 days') AND entry_date <= $2::date
       ORDER BY entry_date ASC`,
      [userId, endDate]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

// Daily nutrition totals joined with same-day sleep and mood, for pattern
// detection (sparky_detect_patterns). The trailing window anchors on `today`,
// the caller's user-timezone day string, and covers exactly `days` days
// ending on it.
async function getDailyCorrelationRows(
  userId: string,
  days: number,
  today: string
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `WITH daily_food AS (
        SELECT
          entry_date,
          SUM(calories * quantity / NULLIF(serving_size, 0)) as calories,
          SUM(protein * quantity / NULLIF(serving_size, 0)) as protein,
          SUM(carbs * quantity / NULLIF(serving_size, 0)) as carbs,
          SUM(fat * quantity / NULLIF(serving_size, 0)) as fat,
          SUM(sugars * quantity / NULLIF(serving_size, 0)) as sugars,
          SUM(sodium * quantity / NULLIF(serving_size, 0)) as sodium,
          SUM(dietary_fiber * quantity / NULLIF(serving_size, 0)) as fiber,
          SUM(saturated_fat * quantity / NULLIF(serving_size, 0)) as sat_fat,
          SUM(cholesterol * quantity / NULLIF(serving_size, 0)) as cholesterol,
          SUM(potassium * quantity / NULLIF(serving_size, 0)) as potassium,
          SUM(vitamin_a * quantity / NULLIF(serving_size, 0)) as vit_a,
          SUM(vitamin_c * quantity / NULLIF(serving_size, 0)) as vit_c,
          SUM(calcium * quantity / NULLIF(serving_size, 0)) as calcium,
          SUM(iron * quantity / NULLIF(serving_size, 0)) as iron
        FROM food_entries
        WHERE user_id = $1 AND entry_date > $3::date - $2::int AND entry_date <= $3::date
          AND NOT ${standaloneCaffeineSql('food_entries')}
        GROUP BY entry_date
      ),
      daily_sleep AS (
        SELECT DISTINCT ON (entry_date) entry_date, duration_in_seconds, COALESCE(NULLIF(sleep_score, 0), sparky_sleep_score) AS sleep_score
        FROM sleep_entries
        WHERE user_id = $1 AND entry_date > $3::date - $2::int AND entry_date <= $3::date
        ORDER BY ${MAIN_SLEEP_ORDER_SQL}
      ),
      daily_mood AS (
        SELECT entry_date, ${DAILY_MOOD_VALUE_SQL} AS mood_value
        FROM mood_entries
        WHERE user_id = $1 AND entry_date > $3::date - $2::int AND entry_date <= $3::date
        GROUP BY entry_date
        HAVING ${DAILY_MOOD_VALUE_SQL} IS NOT NULL
      )
      SELECT
        f.*,
        s.duration_in_seconds, s.sleep_score,
        m.mood_value
      FROM daily_food f
      LEFT JOIN daily_sleep s ON f.entry_date = s.entry_date
      LEFT JOIN daily_mood m ON f.entry_date = m.entry_date
      ORDER BY f.entry_date DESC`,
      [userId, days, today]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

// Most frequently logged foods with >10g protein, for shopping-list
// suggestions (sparky_generate_coaching_plan).
async function getFrequentHighProteinFoods(userId: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT food_name, COUNT(*) as frequency
       FROM food_entries
       WHERE user_id = $1 AND protein > 10
       GROUP BY food_name
       ORDER BY frequency DESC
       LIMIT 5`,
      [userId]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

export interface HeartVitalsAggregates {
  avg_resting_heart_rate: string | number | null;
  avg_hrv: string | number | null;
  avg_workout_heart_rate: string | number | null;
}

// Resting heart rate and overnight HRV from each day's main sleep (one night
// per day, so a nap or a second source does not skew the average), with check-in
// resting heart rate as the fallback for resting HR, and average heart rate
// across logged workouts. Any value is null when nothing was recorded.
async function getHeartVitalsInRange(
  userId: string,
  startDate: string,
  endDate: string
): Promise<HeartVitalsAggregates> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `WITH main_sleep AS (
         SELECT DISTINCT ON (entry_date) entry_date, resting_heart_rate, avg_overnight_hrv
         FROM sleep_entries
         WHERE user_id = $1 AND entry_date >= $2 AND entry_date <= $3
         ORDER BY ${MAIN_SLEEP_ORDER_SQL}
       )
       SELECT
         COALESCE(
           (SELECT AVG(resting_heart_rate) FROM main_sleep WHERE resting_heart_rate > 0),
           (SELECT AVG(resting_heart_rate) FROM check_in_measurements
             WHERE user_id = $1 AND entry_date >= $2 AND entry_date <= $3
               AND resting_heart_rate > 0)
         )::numeric AS avg_resting_heart_rate,
         (SELECT AVG(avg_overnight_hrv) FROM main_sleep WHERE avg_overnight_hrv > 0)::numeric AS avg_hrv,
         (SELECT AVG(session_hr) FROM (
            SELECT AVG(e.avg_heart_rate) FILTER (WHERE e.avg_heart_rate > 0) AS session_hr
            FROM public.exercise_entries e
            WHERE e.user_id = $1 AND e.entry_date >= $2 AND e.entry_date <= $3
              AND ${workoutEntryPredicateSql('e')}
            GROUP BY ${workoutSessionKeySql('e')}
            HAVING ${countedSessionHavingSql('e')}
          ) sessions)::numeric AS avg_workout_heart_rate`,
      [userId, startDate, endDate]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}

export {
  getNutritionAggregates,
  getHeartVitalsInRange,
  getExerciseAggregates,
  getLatestWeightInRange,
  getWaterIntakeTotal,
  getWeightSeries,
  getDailyCalorieSeries,
  get30DayFoodAggregates,
  get30DayExerciseAggregates,
  get30DayMoodAggregates,
  get30DaySleepAggregates,
  get30DayWeightSeries,
  getDailyCorrelationRows,
  getFrequentHighProteinFoods,
};
export default {
  getNutritionAggregates,
  getHeartVitalsInRange,
  getExerciseAggregates,
  getLatestWeightInRange,
  getWaterIntakeTotal,
  getWeightSeries,
  getDailyCalorieSeries,
  get30DayFoodAggregates,
  get30DayExerciseAggregates,
  get30DayMoodAggregates,
  get30DaySleepAggregates,
  get30DayWeightSeries,
  getDailyCorrelationRows,
  getFrequentHighProteinFoods,
};
