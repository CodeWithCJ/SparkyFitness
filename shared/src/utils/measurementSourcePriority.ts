import { isUserOriginatedSource } from '../constants/exercise.ts';
import { sourceDisplayName } from './sourceDisplayName.ts';

/**
 * One key per source, however its tag is spelled: the same service can be
 * stored as `Withings` and `withings`, or `Health Connect` and `HealthConnect`.
 * Two tags shown under one name are one source here too.
 */
export function measurementSourceKey(source: string): string {
  return sourceDisplayName(source)
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

/**
 * Whether a write from `incoming` may replace a value `current` wrote, given
 * the person's ranking (highest first).
 *
 * An empty ranking means the last write wins. With a ranking, a value the
 * person entered always wins and is only replaced by another entry of theirs,
 * a value of unknown source never blocks, and a source left out of the ranking
 * is below every ranked one and level with the others left out.
 */
export function canReplaceMeasurement(
  priority: readonly string[],
  current: string | null | undefined,
  incoming: string | null | undefined
): boolean {
  if (priority.length === 0) return true;
  if (isUserOriginatedSource(incoming)) return true;
  if (!current?.trim()) return true;
  if (isUserOriginatedSource(current)) return false;
  const keys = priority.map(measurementSourceKey);
  const rank = (source: string | null | undefined) => {
    const index = source?.trim()
      ? keys.indexOf(measurementSourceKey(source))
      : -1;
    return index === -1 ? keys.length : index;
  };
  return rank(incoming) <= rank(current);
}
