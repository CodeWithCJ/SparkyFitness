import { apiCall } from '@/api/api';
import { OnboardingData } from '@/types/onboarding';
import type {
  GoalWeightPlanResponse,
  MaintenanceRangeResponse,
  MaintenanceReviewResponse,
  SetGoalWeightResponse,
  SetMaintenanceRangeBody,
} from '@workspace/shared';

/**
 * Submits the completed onboarding form data to the backend.
 * @param data The user's onboarding data.
 * @returns {Promise<any>} The response from the server.
 */
export const submitOnboardingData = async (data: OnboardingData) => {
  try {
    const response = await apiCall('/onboarding', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(data),
    });
    return response;
  } catch (error) {
    console.error('Error submitting onboarding data:', error);
    throw error;
  }
};

/**
 * Fetches the user's onboarding completion status from the backend.
 * @returns {Promise<{ onboardingComplete: boolean; onboardingSkipped: boolean }>}
 */
export const getOnboardingStatus = async (): Promise<{
  onboardingComplete: boolean;
  onboardingSkipped: boolean;
}> => {
  try {
    const response = await apiCall('/onboarding/status');
    return response;
  } catch (error) {
    console.error('Error fetching onboarding status:', error);
    return { onboardingComplete: true, onboardingSkipped: false };
  }
};

/**
 * Marks the onboarding wizard as skipped on the backend, so it persists across reloads.
 * @returns {Promise<any>} The response from the server.
 */
export const skipOnboarding = async () => {
  try {
    const response = await apiCall('/onboarding/skip', {
      method: 'POST',
    });
    return response;
  } catch (error) {
    console.error('Error skipping onboarding:', error);
    throw error;
  }
};

/**
 * Resets the user's onboarding completion status on the backend.
 * @returns {Promise<any>} The response from the server.
 */
export const resetOnboardingStatus = async () => {
  try {
    const response = await apiCall('/onboarding/reset', {
      method: 'POST',
    });
    return response;
  } catch (error) {
    console.error('Error resetting onboarding status:', error);
    throw error;
  }
};

/**
 * Sets or clears the user's goal weight and, when given, its target date.
 * @param targetWeightKg Goal weight in kilograms, or null to clear it (and its date).
 * @param targetDate YYYY-MM-DD, null to clear the date, or undefined to keep it.
 */
export const setTargetWeight = async (
  targetWeightKg: number | null,
  targetDate?: string | null
): Promise<SetGoalWeightResponse> => {
  return apiCall('/onboarding/target-weight', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(
      targetDate === undefined
        ? { targetWeight: targetWeightKg }
        : { targetWeight: targetWeightKg, targetDate }
    ),
  });
};

/** Where the goal weight and its target date stand against the calorie goal. */
export const getGoalWeightPlan = async (): Promise<GoalWeightPlanResponse> => {
  return apiCall('/onboarding/target-weight/plan', { method: 'GET' });
};

/**
 * Sets or clears the user's body fat % goal.
 * @param targetBodyFatPercentage Target body fat in percent, or null to clear it.
 */
export const setTargetBodyFat = async (
  targetBodyFatPercentage: number | null
): Promise<{ targetBodyFatPercentage: number | null }> => {
  return apiCall('/onboarding/target-body-fat', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ targetBodyFatPercentage }),
  });
};

/** Where the weight trend stands against the maintenance range. */
export const getMaintenanceRange =
  async (): Promise<MaintenanceRangeResponse> => {
    return apiCall('/onboarding/maintenance-range', { method: 'GET' });
  };

/** Saves the range (kg), or null for "I don't want one". */
export const saveMaintenanceRange = async (
  body: SetMaintenanceRangeBody
): Promise<MaintenanceRangeResponse> => {
  return apiCall('/onboarding/maintenance-range', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
};

export const dismissMaintenanceCard =
  async (): Promise<MaintenanceRangeResponse> => {
    return apiCall('/onboarding/maintenance-range/dismiss', { method: 'POST' });
  };

export const getMaintenanceReview =
  async (): Promise<MaintenanceReviewResponse> => {
    return apiCall('/onboarding/maintenance-range/review', { method: 'GET' });
  };
