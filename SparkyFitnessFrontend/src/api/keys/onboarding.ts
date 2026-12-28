export const onboardingKeys = {
  all: ['onboarding'] as const,
  status: () => [...onboardingKeys.all, 'status'] as const,
  maintenanceRange: () => [...onboardingKeys.all, 'maintenanceRange'] as const,
  maintenanceReview: () =>
    [...onboardingKeys.all, 'maintenanceReview'] as const,
  goalWeightPlan: () => [...onboardingKeys.all, 'goalWeightPlan'] as const,
};
