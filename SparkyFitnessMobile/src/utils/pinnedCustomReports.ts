import type { CustomReportResponse } from '@workspace/shared';

/**
 * How many custom reports can sit in the Dashboard's Health Trends. Each one is a page
 * that asks the server for its own daily values, so the number stays small.
 */
export const MAX_PINNED_CUSTOM_REPORTS = 3;

/** A pinned report's page key in the pager, apart from the built-in graph keys. */
export const customReportPageKey = (id: string): string => `custom:${id}`;

/**
 * How many pins count toward the limit. With `knownIds` (the saved reports), a pin whose
 * report was deleted on the web no longer fills a slot, though it stays stored so a
 * report only missing from an offline copy comes back by itself.
 */
export function countLivePins(
  pinnedIds: readonly string[],
  knownIds?: readonly string[]
): number {
  return knownIds
    ? pinnedIds.filter((id) => knownIds.includes(id)).length
    : pinnedIds.length;
}

/**
 * The pinned list after turning `id` on or off. Pinning past the limit, or a report
 * that is already pinned, changes nothing; a new pin goes last.
 */
export function withCustomReportPinned(
  pinnedIds: readonly string[],
  id: string,
  pinned: boolean,
  knownIds?: readonly string[]
): string[] {
  const rest = pinnedIds.filter((existing) => existing !== id);
  if (!pinned) return rest;
  if (pinnedIds.includes(id)) return [...pinnedIds];
  if (countLivePins(pinnedIds, knownIds) >= MAX_PINNED_CUSTOM_REPORTS) {
    return [...pinnedIds];
  }
  return [...rest, id];
}

/**
 * The pinned list with `id` moved one place earlier (`-1`) or later (`1`). An id that
 * is not pinned, or already at that end, changes nothing.
 */
export function movePinnedCustomReport(
  pinnedIds: readonly string[],
  id: string,
  delta: -1 | 1
): string[] {
  const from = pinnedIds.indexOf(id);
  const to = from + delta;
  if (from === -1 || to < 0 || to >= pinnedIds.length) return [...pinnedIds];
  const next = [...pinnedIds];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/**
 * The saved reports that are pinned, in the order they were pinned. A pinned id with no
 * saved report (deleted on the web) is left out; it stays stored, so a report that is
 * only missing from a copy kept while offline comes back by itself.
 */
export function selectPinnedCustomReports(
  reports: readonly CustomReportResponse[],
  pinnedIds: readonly string[]
): CustomReportResponse[] {
  return pinnedIds
    .flatMap((id) => {
      const report = reports.find((item) => item.id === id);
      return report ? [report] : [];
    })
    .slice(0, MAX_PINNED_CUSTOM_REPORTS);
}
