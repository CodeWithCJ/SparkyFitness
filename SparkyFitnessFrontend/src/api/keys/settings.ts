export const externalProviderKeys = {
  all: ['externalProviders'] as const,
  lists: () => [...externalProviderKeys.all, 'list'] as const,
};

export const openFoodFactsContributionKeys = {
  all: ['openFoodFactsContributions'] as const,
  user: () => [...openFoodFactsContributionKeys.all, 'user'] as const,
};

export const syncedDataKeys = {
  all: ['syncedData'] as const,
  sources: () => [...syncedDataKeys.all, 'sources'] as const,
};

export const familyAccessKeys = {
  all: ['familyAccess'] as const,
  lists: () => [...familyAccessKeys.all, 'list'] as const,
  userSearch: (email: string) =>
    [...familyAccessKeys.all, 'search', email] as const,
};

export const passkeyKeys = {
  all: ['passkeys'] as const,
  lists: () => [...passkeyKeys.all, 'list'] as const,
};

export const waterContainerKeys = {
  all: ['waterContainers'] as const,
  lists: () => [...waterContainerKeys.all, 'list'] as const,
};

export const apiKeyKeys = {
  all: ['apiKeys'] as const,
  lists: () => [...apiKeyKeys.all, 'list'] as const,
};

export const preferencesKeys = {
  all: ['preferences'] as const,
  user: () => [...preferencesKeys.all, 'user'] as const,
  nutrients: () => [...preferencesKeys.all, 'nutrients'] as const,
  nutrientGoalDirection: () =>
    [...preferencesKeys.all, 'nutrient-goal-direction'] as const,
  heartRateZones: () => [...preferencesKeys.all, 'heart-rate-zones'] as const,
  // Keyed by account, so a save that ends after a switch lands on its own.
  measurementSourcePriority: (userId: string) =>
    [...preferencesKeys.all, 'measurement-source-priority', userId] as const,
};

export const featureChoicesKeys = {
  all: ['featureChoices'] as const,
};
