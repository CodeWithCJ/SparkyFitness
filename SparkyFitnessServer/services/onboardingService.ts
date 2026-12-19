import onboardingRepository, {
  type OnboardingSubmission,
} from '../models/onboardingRepository.js';
import { todayInZone } from '@workspace/shared';
import { log } from '../config/logging.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

/**
 * Finishing the onboarding as Female turns cycle tracking on (#3487 step 7).
 * Only the answer sent with the onboarding counts, never the profile's gender,
 * which Settings → Profile can change later without moving the switch.
 */
function turnsOnCycle(sex: unknown): boolean {
  return typeof sex === 'string' && sex.trim().toLowerCase() === 'female';
}

/**
 * Processes and saves the user's onboarding data. Finishing as Female also
 * turns cycle tracking on when the account has no cycle settings yet. Nothing
 * is stored for any other answer: a stored "off" would read as cycle turned
 * off on purpose and hide the person's cycle data elsewhere.
 * @param userId - The UUID of the user.
 * @param data - The onboarding form data.
 */
async function processOnboardingData(
  userId: string,
  data: OnboardingSubmission
) {
  try {
    // Whether cycle was turned on is deliberately not logged: a line written
    // only for Female answers would put the person's answer in the logs.
    await onboardingRepository.saveOnboardingData(userId, data, {
      turnOnCycle: turnsOnCycle(data.sex),
    });
    log('info', `Successfully processed onboarding for user: ${userId}`);
  } catch (error) {
    log('error', `Error processing onboarding data for user ${userId}:`, error);
    throw new Error('Failed to save onboarding data.', { cause: error });
  }
}
/**
 * Checks if a user has completed the onboarding process.
 * @param {string} userId - The UUID of the user.
 * @returns {Promise<boolean>} True if onboarding is complete, false otherwise.
 */
async function checkOnboardingStatus(userId: string) {
  try {
    const statusRecord = await onboardingRepository.getOnboardingStatus(userId);
    if (!statusRecord) {
      return { onboarding_complete: false, onboarding_skipped: false };
    }
    return {
      onboarding_complete: statusRecord.onboarding_complete,
      onboarding_skipped: statusRecord.onboarding_skipped,
    };
  } catch (error) {
    log('error', `Error checking onboarding status for user ${userId}:`, error);
    return { onboarding_complete: true, onboarding_skipped: false };
  }
}
/**
 * Resets the onboarding completion status for a given user.
 * @param {string} userId - The UUID of the user.
 * @returns {Promise<void>}
 */
async function resetOnboardingStatus(userId: string) {
  try {
    await onboardingRepository.resetOnboardingStatus(userId);
    log('info', `Successfully reset onboarding status for user: ${userId}`);
  } catch (error) {
    log(
      'error',
      `Error resetting onboarding status for user ${userId}:`,
      error
    );
    throw new Error('Failed to reset onboarding status.', { cause: error });
  }
}
/**
 * Marks the onboarding wizard as skipped for a given user.
 * @param {string} userId - The UUID of the user.
 * @returns {Promise<void>}
 */
async function skipOnboarding(userId: string) {
  try {
    await onboardingRepository.setOnboardingSkipped(userId);
    log('info', `Successfully set onboarding skipped for user: ${userId}`);
  } catch (error) {
    log('error', `Error setting onboarding skipped for user ${userId}:`, error);
    throw new Error('Failed to skip onboarding.', { cause: error });
  }
}
/**
 * Sets or clears the user's target weight, and its target date when given,
 * without touching the rest of onboarding.
 * @param userId - The UUID of the user.
 * @param targetWeightKg - Target weight in kg, or null to clear it (and the date).
 * @param targetDate - YYYY-MM-DD, null to clear, or undefined to keep the saved date.
 */
async function setTargetWeight(
  userId: string,
  targetWeightKg: number | null,
  targetDate?: string | null
) {
  try {
    const today = todayInZone(await loadUserTimezone(userId));
    // The saved pair comes back from the same statement that wrote it, so an
    // overlapping update cannot mix its date into this response.
    return await onboardingRepository.setTargetWeight(
      userId,
      targetWeightKg,
      targetDate,
      today
    );
  } catch (error) {
    log('error', `Error saving target weight for user ${userId}:`, error);
    throw new Error('Failed to save target weight.', { cause: error });
  }
}
/**
 * Sets or clears the user's target body fat % without touching the rest of onboarding.
 * @param userId - The UUID of the user.
 * @param targetBodyFatPercent - Target body fat in percent, or null to clear it.
 */
async function setTargetBodyFat(
  userId: string,
  targetBodyFatPercent: number | null
) {
  try {
    await onboardingRepository.setTargetBodyFat(userId, targetBodyFatPercent);
  } catch (error) {
    log('error', `Error saving target body fat for user ${userId}:`, error);
    throw new Error('Failed to save target body fat.', { cause: error });
  }
}
export { processOnboardingData };
export { setTargetWeight };
export { setTargetBodyFat };
export { checkOnboardingStatus };
export { resetOnboardingStatus };
export { skipOnboarding };
export default {
  processOnboardingData,
  setTargetWeight,
  setTargetBodyFat,
  checkOnboardingStatus,
  resetOnboardingStatus,
  skipOnboarding,
};
