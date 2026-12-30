export const achievementKeys = {
  all: ['achievements'] as const,
  /** Whether the admin switch is on (any signed-in person may ask). */
  status: () => [...achievementKeys.all, 'status'] as const,
  /** Everything scored from the diary: a diary change can move any of it. */
  scored: () => [...achievementKeys.all, 'scored'] as const,
  overview: () => [...achievementKeys.scored(), 'overview'] as const,
  history: (from: string, to: string) =>
    [...achievementKeys.scored(), 'history', from, to] as const,
  events: () => [...achievementKeys.scored(), 'events'] as const,
  leaderboards: () => [...achievementKeys.scored(), 'leaderboard'] as const,
  leaderboard: (period: string) =>
    [...achievementKeys.leaderboards(), period] as const,
};
