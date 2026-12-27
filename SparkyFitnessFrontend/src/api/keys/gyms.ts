export const gymKeys = {
  all: ['gyms'] as const,
  lists: () => [...gymKeys.all, 'list'] as const,
};
