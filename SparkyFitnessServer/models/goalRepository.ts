import { getClient } from '../db/poolManager.js';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getGoalByDate(userId: any, selectedDate: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT calories, protein, carbs, fat, water_goal_ml,
               saturated_fat, polyunsaturated_fat, monounsaturated_fat, trans_fat,
               cholesterol, sodium, potassium, dietary_fiber, sugars,
               vitamin_a, vitamin_c, calcium, iron,
               caffeine_mg, alcohol_g, added_sugars,
               target_exercise_calories_burned, target_exercise_duration_minutes, target_steps,
               protein_percentage, carbs_percentage, fat_percentage,
               protein_g_per_kg, carbs_g_per_kg, fat_g_per_kg, macro_reference_weight_kg,
               breakfast_percentage, lunch_percentage, dinner_percentage, snacks_percentage,
               custom_meal_percentages, custom_nutrients
        FROM user_goals
        WHERE user_id = $1 AND goal_date = $2
        ORDER BY updated_at DESC, created_at DESC -- Prioritize most recently updated/created
        LIMIT 1`,
      [userId, selectedDate]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}

async function getAllHistoricalGoals(userId: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT DISTINCT ON (goal_date)
              goal_date,
              calories, protein, carbs, fat, water_goal_ml,
              saturated_fat, polyunsaturated_fat, monounsaturated_fat, trans_fat,
              cholesterol, sodium, potassium, dietary_fiber, sugars,
              vitamin_a, vitamin_c, calcium, iron,
              caffeine_mg, alcohol_g, added_sugars,
              target_exercise_calories_burned, target_exercise_duration_minutes, target_steps,
              protein_percentage, carbs_percentage, fat_percentage,
              protein_g_per_kg, carbs_g_per_kg, fat_g_per_kg, macro_reference_weight_kg,
              breakfast_percentage, lunch_percentage, dinner_percentage, snacks_percentage,
              custom_meal_percentages, custom_nutrients
       FROM user_goals
       WHERE user_id = $1
       ORDER BY goal_date DESC, updated_at DESC, created_at DESC`,
      [userId]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

async function getGoalsInRange(
  userId: string,
  startDate: string,
  endDate: string
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT DISTINCT ON (goal_date)
              goal_date,
              calories, protein, carbs, fat, water_goal_ml,
              saturated_fat, polyunsaturated_fat, monounsaturated_fat, trans_fat,
              cholesterol, sodium, potassium, dietary_fiber, sugars,
              vitamin_a, vitamin_c, calcium, iron,
              caffeine_mg, alcohol_g, added_sugars,
              target_exercise_calories_burned, target_exercise_duration_minutes, target_steps,
              protein_percentage, carbs_percentage, fat_percentage,
              protein_g_per_kg, carbs_g_per_kg, fat_g_per_kg, macro_reference_weight_kg,
              breakfast_percentage, lunch_percentage, dinner_percentage, snacks_percentage,
              custom_meal_percentages, custom_nutrients
       FROM user_goals
       WHERE user_id = $1
         AND goal_date BETWEEN $2 AND $3
       ORDER BY goal_date ASC, updated_at DESC, created_at DESC`,
      [userId, startDate, endDate]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getMostRecentGoalBeforeDate(userId: any, selectedDate: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT calories, protein, carbs, fat, water_goal_ml,
               saturated_fat, polyunsaturated_fat, monounsaturated_fat, trans_fat,
               cholesterol, sodium, potassium, dietary_fiber, sugars,
               vitamin_a, vitamin_c, calcium, iron,
               caffeine_mg, alcohol_g, added_sugars,
               target_exercise_calories_burned, target_exercise_duration_minutes, target_steps,
               protein_percentage, carbs_percentage, fat_percentage,
               protein_g_per_kg, carbs_g_per_kg, fat_g_per_kg, macro_reference_weight_kg,
               breakfast_percentage, lunch_percentage, dinner_percentage, snacks_percentage,
               custom_meal_percentages, custom_nutrients
        FROM user_goals
        WHERE user_id = $1 AND (goal_date < $2 OR goal_date IS NULL)
        ORDER BY goal_date DESC NULLS LAST
        LIMIT 1`,
      [userId, selectedDate]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function upsertGoal(goalData: any) {
  const client = await getClient(goalData.user_id); // User-specific operation
  try {
    const result = await client.query(
      `INSERT INTO user_goals (
        user_id, goal_date, calories, protein, carbs, fat, water_goal_ml,
        saturated_fat, polyunsaturated_fat, monounsaturated_fat, trans_fat,
        cholesterol, sodium, potassium, dietary_fiber, sugars,
        vitamin_a, vitamin_c, calcium, iron,
        target_exercise_calories_burned, target_exercise_duration_minutes,
        protein_percentage, carbs_percentage, fat_percentage,
        breakfast_percentage, lunch_percentage, dinner_percentage, snacks_percentage,
        custom_meal_percentages, custom_nutrients, created_at, updated_at,
        caffeine_mg, alcohol_g, target_steps,
        protein_g_per_kg, carbs_g_per_kg, fat_g_per_kg, macro_reference_weight_kg,
        added_sugars
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $38, $39, $40, $41, $42)
      ON CONFLICT (user_id, COALESCE(goal_date, '1900-01-01'::date))
      DO UPDATE SET
        calories = EXCLUDED.calories,
        protein = EXCLUDED.protein,
        carbs = EXCLUDED.carbs,
        fat = EXCLUDED.fat,
        water_goal_ml = EXCLUDED.water_goal_ml,
        saturated_fat = EXCLUDED.saturated_fat,
        polyunsaturated_fat = EXCLUDED.polyunsaturated_fat,
        monounsaturated_fat = EXCLUDED.monounsaturated_fat,
        trans_fat = EXCLUDED.trans_fat,
        cholesterol = EXCLUDED.cholesterol,
        sodium = EXCLUDED.sodium,
        potassium = EXCLUDED.potassium,
        dietary_fiber = EXCLUDED.dietary_fiber,
        sugars = EXCLUDED.sugars,
        vitamin_a = EXCLUDED.vitamin_a,
        vitamin_c = EXCLUDED.vitamin_c,
        calcium = EXCLUDED.calcium,
        iron = EXCLUDED.iron,
        target_exercise_calories_burned = EXCLUDED.target_exercise_calories_burned,
        target_exercise_duration_minutes = EXCLUDED.target_exercise_duration_minutes,
        protein_percentage = EXCLUDED.protein_percentage,
        carbs_percentage = EXCLUDED.carbs_percentage,
        fat_percentage = EXCLUDED.fat_percentage,
        protein_g_per_kg = EXCLUDED.protein_g_per_kg,
        carbs_g_per_kg = EXCLUDED.carbs_g_per_kg,
        fat_g_per_kg = EXCLUDED.fat_g_per_kg,
        macro_reference_weight_kg = EXCLUDED.macro_reference_weight_kg,
        breakfast_percentage = EXCLUDED.breakfast_percentage,
        lunch_percentage = EXCLUDED.lunch_percentage,
        dinner_percentage = EXCLUDED.dinner_percentage,
        snacks_percentage = EXCLUDED.snacks_percentage,
        custom_meal_percentages = EXCLUDED.custom_meal_percentages,
        custom_nutrients = EXCLUDED.custom_nutrients,
        caffeine_mg = EXCLUDED.caffeine_mg,
        alcohol_g = EXCLUDED.alcohol_g,
        added_sugars = CASE WHEN $43::boolean THEN EXCLUDED.added_sugars ELSE user_goals.added_sugars END,
        -- A client that predates the steps goal omits it; keep the stored value.
        target_steps = CASE WHEN $37::boolean THEN EXCLUDED.target_steps ELSE user_goals.target_steps END,
        updated_at = now()
      RETURNING *`,
      [
        goalData.user_id,
        goalData.goal_date,
        goalData.calories,
        goalData.protein,
        goalData.carbs,
        goalData.fat,
        goalData.water_goal_ml,
        goalData.saturated_fat,
        goalData.polyunsaturated_fat,
        goalData.monounsaturated_fat,
        goalData.trans_fat,
        goalData.cholesterol,
        goalData.sodium,
        goalData.potassium,
        goalData.dietary_fiber,
        goalData.sugars,
        goalData.vitamin_a,
        goalData.vitamin_c,
        goalData.calcium,
        goalData.iron,
        goalData.target_exercise_calories_burned,
        goalData.target_exercise_duration_minutes,
        goalData.protein_percentage,
        goalData.carbs_percentage,
        goalData.fat_percentage,
        goalData.breakfast_percentage,
        goalData.lunch_percentage,
        goalData.dinner_percentage,
        goalData.snacks_percentage,
        goalData.custom_meal_percentages || {},
        goalData.custom_nutrients || {},
        new Date(), // for created_at
        new Date(), // for updated_at
        goalData.caffeine_mg,
        goalData.alcohol_g,
        goalData.target_steps ?? null,
        goalData.target_steps !== undefined,
        goalData.protein_g_per_kg ?? null,
        goalData.carbs_g_per_kg ?? null,
        goalData.fat_g_per_kg ?? null,
        goalData.macro_reference_weight_kg ?? null,
        goalData.added_sugars ?? null,
        goalData.added_sugars !== undefined,
      ]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteGoalsInRange(userId: any, startDate: any, endDate: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    await client.query(
      `DELETE FROM user_goals
       WHERE user_id = $1
         AND goal_date >= $2
         AND goal_date < $3
         AND goal_date IS NOT NULL`,
      [userId, startDate, endDate]
    );
    return true;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteDefaultGoal(userId: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    await client.query(
      `DELETE FROM user_goals
       WHERE user_id = $1 AND goal_date IS NULL`,
      [userId]
    );
    return true;
  } finally {
    client.release();
  }
}
// Compact goal history (one row per user_goals record, newest first). Backs
// the chatbot list_goal_timeline action.
// goal_date is null for the default row. db/poolManager.ts parses NUMERIC
// into numbers and keeps DATE as a YYYY-MM-DD string (dayString also takes a
// Date, as a plain pg client returns).
export type GoalTimelineRow = {
  id: string;
  goal_date: string | Date | null;
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  water_goal_ml: number | null;
};

async function getGoalTimeline(userId: string): Promise<GoalTimelineRow[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT id, goal_date, calories, protein, carbs, fat, water_goal_ml
       FROM user_goals
       WHERE user_id = $1
       ORDER BY goal_date DESC`,
      [userId]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

export { getGoalByDate };
export { getMostRecentGoalBeforeDate };
export { getAllHistoricalGoals };
export { upsertGoal };
export { deleteGoalsInRange };
export { deleteDefaultGoal };
export { getGoalsInRange };
export { getGoalTimeline };
export default {
  getGoalByDate,
  getMostRecentGoalBeforeDate,
  getAllHistoricalGoals,
  upsertGoal,
  deleteGoalsInRange,
  deleteDefaultGoal,
  getGoalsInRange,
  getGoalTimeline,
};
