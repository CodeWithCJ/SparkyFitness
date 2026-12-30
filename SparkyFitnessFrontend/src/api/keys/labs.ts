export const labKeys = {
  all: ['labs'] as const,
  markers: () => [...labKeys.all, 'markers'] as const,
  latest: () => [...labKeys.all, 'latest'] as const,
  allResults: () => [...labKeys.all, 'all-results'] as const,
  aliases: () => [...labKeys.all, 'aliases'] as const,
  names: () => [...labKeys.all, 'names'] as const,
  histories: () => [...labKeys.all, 'history'] as const,
  history: (marker: string) => [...labKeys.histories(), marker] as const,
};
