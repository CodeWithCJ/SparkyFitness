import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import cycleRepository from './cycleRepository.js';

/** The answers the web onboarding wizard sends with `POST /api/onboarding`. */
export interface OnboardingSubmission {
  sex: string;
  primaryGoal: string;
  currentWeight: number;
  height: number;
  birthDate: string;
  bodyFatRange?: string | null;
  targetWeight: number;
  mealsPerDay?: number | null;
  activityLevel: string;
  addBurnedCalories?: boolean | null;
}

interface SaveOnboardingOptions {
  /** Turn cycle tracking on if the account has no cycle settings yet (#3487 step 7). */
  turnOnCycle: boolean;
}

/**
 * Saves onboarding data and updates the user's status to complete, in one
 * transaction. With `turnOnCycle` it also turns cycle tracking on for someone
 * with no cycle settings yet, in the same transaction, so both are saved or
 * neither is.
 * @param userId - The UUID of the user.
 * @param data - The onboarding form data.
 * @returns Whether cycle tracking was turned on.
 */
async function saveOnboardingData(
  userId: string,
  data: OnboardingSubmission,
  { turnOnCycle }: SaveOnboardingOptions
): Promise<{ cycleTurnedOn: boolean }> {
  const {
    sex,
    primaryGoal,
    currentWeight,
    height,
    birthDate,
    bodyFatRange,
    targetWeight,
    mealsPerDay,
    activityLevel,
    addBurnedCalories,
  } = data;
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    // Query 1: Insert or update the detailed onboarding data.
    const onboardingQuery = `
      INSERT INTO onboarding_data (
        user_id, sex, primary_goal, current_weight, height, birth_date,
        body_fat_range, target_weight, meals_per_day, activity_level, add_burned_calories
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
      ON CONFLICT (user_id) DO UPDATE SET
        sex = EXCLUDED.sex, primary_goal = EXCLUDED.primary_goal, current_weight = EXCLUDED.current_weight,
        height = EXCLUDED.height, birth_date = EXCLUDED.birth_date, body_fat_range = EXCLUDED.body_fat_range,
        target_weight = EXCLUDED.target_weight, meals_per_day = EXCLUDED.meals_per_day,
        activity_level = EXCLUDED.activity_level, add_burned_calories = EXCLUDED.add_burned_calories;
    `;
    await client.query(onboardingQuery, [
      userId,
      sex,
      primaryGoal,
      currentWeight,
      height,
      birthDate,
      bodyFatRange,
      targetWeight,
      mealsPerDay,
      activityLevel,
      addBurnedCalories,
    ]);
    // Query 2: Mark onboarding as complete and clear any skipped flag.
    const statusQuery = `
      UPDATE onboarding_status
      SET onboarding_complete = TRUE, onboarding_skipped = FALSE, updated_at = NOW()
      WHERE user_id = $1;
    `;
    await client.query(statusQuery, [userId]);
    // Query 3: cycle on, only when there are no cycle settings yet.
    const cycleTurnedOn = turnOnCycle
      ? await cycleRepository.turnOnIfNoSettings(client, userId)
      : false;
    await client.query('COMMIT');
    return { cycleTurnedOn };
  } catch (error) {
    await client.query('ROLLBACK');
    log('error', 'Error in saveOnboardingData repository:', error);
    throw error;
  } finally {
    client.release();
  }
}
/**
 * Fetches the onboarding completion status for a given user.
 * @param {string} userId - The UUID of the user.
 * @returns {Promise<object|null>} The database row or null if not found.
 */
async function getOnboardingStatus(userId: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'SELECT onboarding_complete, onboarding_skipped FROM onboarding_status WHERE user_id = $1',
      [userId]
    );
    return result.rows[0] || null;
  } catch (error) {
    log('error', 'Error in getOnboardingStatus repository:', error);
    throw error;
  } finally {
    client.release();
  }
}
/**
 * Resets the onboarding completion status for a given user to FALSE.
 * @param {string} userId - The UUID of the user.
 * @returns {Promise<void>}
 */
async function resetOnboardingStatus(userId: string) {
  const client = await getClient(userId);
  try {
    const query = `
      UPDATE onboarding_status
      SET onboarding_complete = FALSE, updated_at = NOW()
      WHERE user_id = $1;
    `;
    await client.query(query, [userId]);
  } catch (error) {
    log('error', 'Error in resetOnboardingStatus repository:', error);
    throw error;
  } finally {
    client.release();
  }
}
/**
 * Marks the onboarding wizard as skipped for a given user.
 * @param {string} userId - The UUID of the user.
 * @returns {Promise<void>}
 */
async function setOnboardingSkipped(userId: string) {
  const client = await getClient(userId);
  try {
    const query = `
      UPDATE onboarding_status
      SET onboarding_skipped = TRUE, updated_at = NOW()
      WHERE user_id = $1;
    `;
    await client.query(query, [userId]);
  } catch (error) {
    log('error', 'Error in setOnboardingSkipped repository:', error);
    throw error;
  } finally {
    client.release();
  }
}
/**
 * Sets or clears only the user's target weight, creating the onboarding row when the
 * user skipped onboarding.
 * @param userId - The UUID of the user.
 * @param targetWeightKg - Target weight in kg, or null to clear it.
 */
async function setTargetWeight(userId: string, targetWeightKg: number | null) {
  const client = await getClient(userId);
  try {
    await client.query(
      `INSERT INTO onboarding_data (user_id, target_weight)
       VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET target_weight = EXCLUDED.target_weight`,
      [userId, targetWeightKg]
    );
  } catch (error) {
    log('error', 'Error in setTargetWeight repository:', error);
    throw error;
  } finally {
    client.release();
  }
}
export { saveOnboardingData };
export { setTargetWeight };
export { getOnboardingStatus };
export { resetOnboardingStatus };
export { setOnboardingSkipped };
export default {
  saveOnboardingData,
  setTargetWeight,
  getOnboardingStatus,
  resetOnboardingStatus,
  setOnboardingSkipped,
};
