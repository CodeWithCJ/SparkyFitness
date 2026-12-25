import {
  matchesNormalizedSearch,
  normalizeSearchText,
} from './searchNormalize.ts';

/** What Settings search looks through for one setting. */
export interface SettingsSearchable {
  title: string;
  /** Where the setting lives, e.g. "Workout". */
  path: string;
  /** Other words someone might type for it. */
  keywords?: string;
}

/**
 * The settings that match `query`, best first: the title starts with it, then
 * the title holds every word, then the other words or the path do. Order within
 * a rank is the order given. An empty query matches nothing.
 */
export function rankSettings<T extends SettingsSearchable>(
  entries: readonly T[],
  query: string
): T[] {
  const needle = normalizeSearchText(query).trim();
  if (!needle) return [];

  const ranks: T[][] = [[], [], []];
  for (const entry of entries) {
    if (normalizeSearchText(entry.title).startsWith(needle)) {
      ranks[0]?.push(entry);
    } else if (matchesNormalizedSearch(entry.title, needle)) {
      ranks[1]?.push(entry);
    } else if (
      matchesNormalizedSearch(
        `${entry.title} ${entry.keywords ?? ''} ${entry.path}`,
        needle
      )
    ) {
      ranks[2]?.push(entry);
    }
  }
  return ranks.flat();
}
