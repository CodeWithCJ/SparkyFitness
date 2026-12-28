export const routinesKeys = {
  all: ['routines'] as const,
  day: (date: string) => [...routinesKeys.all, 'day', date] as const,
};
