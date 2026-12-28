export const accountKeys = {
  all: ['account'] as const,
  requests: () => [...accountKeys.all, 'requests'] as const,
  children: () => [...accountKeys.all, 'children'] as const,
  claimedLink: () => [...accountKeys.all, 'claimed-link'] as const,
  recovery: () => [...accountKeys.all, 'recovery'] as const,
  history: () => [...accountKeys.all, 'history'] as const,
  invites: () => [...accountKeys.all, 'invites'] as const,
};
