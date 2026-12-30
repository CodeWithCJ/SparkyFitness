export const liveShareKeys = {
  all: ['liveShare'] as const,
  view: (token: string) => [...liveShareKeys.all, 'view', token] as const,
};
