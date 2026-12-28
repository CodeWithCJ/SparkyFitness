export const shoeKeys = {
  all: ['shoes'] as const,
  lists: () => [...shoeKeys.all, 'list'] as const,
  garminGear: () => [...shoeKeys.all, 'garminGear'] as const,
  list: (status?: string) => [...shoeKeys.lists(), status ?? 'all'] as const,
};
