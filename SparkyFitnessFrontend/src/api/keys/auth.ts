export const authKeys = {
  settings: ['auth', 'settings'] as const,
  oidcProviders: ['auth', 'oidcProviders'] as const,
  mfaFactors: (email: string) => ['auth', 'mfaFactors', email] as const,
  identity: ['identity', 'accessible-users'],
  mfaStatus: (userId: string) => ['identity', 'mfa-status', userId] as const,
};
