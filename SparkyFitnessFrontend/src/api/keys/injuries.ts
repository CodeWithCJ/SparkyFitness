export const injuryKeys = {
  all: ['injuries'] as const,
  list: () => [...injuryKeys.all, 'list'] as const,
  detail: (id: string) => [...injuryKeys.all, 'detail', id] as const,
};
