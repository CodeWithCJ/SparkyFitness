/**
 * Reads the daily totals and workouts of a date range, in the windows Huawei
 * accepts.
 */
import {
  addDays,
  compareDays,
  dayRangeToUtcRange,
  daysInRange,
  localDateTimeToUtc,
} from '@workspace/shared';
import { HuaweiApiError, type HuaweiSession } from './huaweiClient.js';
import {
  HUAWEI_DAILY_DATA_TYPES,
  HUAWEI_DETAIL_DATA_TYPES,
  HUAWEI_MAX_QUERY_DAYS,
  type HuaweiDailyKind,
} from './huaweiConstants.js';

const MAX_PAGES = 100;

export interface DayWindow {
  start: string;
  end: string;
}

export interface DailyWindow extends DayWindow {
  /** Huawei's form, e.g. `+0800`. */
  timeZone: string;
}

/** The UTC offset in force at noon of `day` in `tz`, as `+hhmm`. */
export function offsetOfDay(day: string, tz: string): string {
  const noon = localDateTimeToUtc(`${day}T12:00:00`, tz);
  const [year, month, date] = day.split('-').map(Number);
  const minutes = Math.round(
    (Date.UTC(year!, month! - 1, date!, 12) - noon.getTime()) / 60_000
  );
  const abs = Math.abs(minutes);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${minutes < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`;
}

/** Windows of at most 30 days. */
export function splitDays(start: string, end: string): DayWindow[] {
  const windows: DayWindow[] = [];
  let from = start;
  while (compareDays(from, end) <= 0) {
    const last = addDays(from, HUAWEI_MAX_QUERY_DAYS - 1);
    const to = compareDays(last, end) > 0 ? end : last;
    windows.push({ start: from, end: to });
    from = addDays(to, 1);
  }
  return windows;
}

/**
 * Windows for the daily totals. One request takes one UTC offset, so a window
 * also ends where the person's zone changes it (daylight saving).
 */
export function dailyWindows(
  start: string,
  end: string,
  tz: string
): DailyWindow[] {
  return splitDays(start, end).flatMap((window) => {
    const parts: DailyWindow[] = [];
    for (
      let day = window.start;
      compareDays(day, window.end) <= 0;
      day = addDays(day, 1)
    ) {
      const timeZone = offsetOfDay(day, tz);
      const last = parts[parts.length - 1];
      if (last && last.timeZone === timeZone) last.end = day;
      else parts.push({ start: day, end: day, timeZone });
    }
    return parts;
  });
}

const compact = (day: string) => day.replaceAll('-', '');

export async function fetchDailyGroups(
  session: HuaweiSession,
  kind: HuaweiDailyKind,
  start: string,
  end: string,
  tz: string
): Promise<unknown[]> {
  const groups: unknown[] = [];
  const read = async (window: DailyWindow): Promise<void> => {
    try {
      const response = await session.post<{ group?: unknown[] }>(
        '/sampleSet:dailyPolymerize',
        {
          dataTypes: [HUAWEI_DAILY_DATA_TYPES[kind].dataType],
          startDay: compact(window.start),
          endDay: compact(window.end),
          timeZone: window.timeZone,
        }
      );
      groups.push(...(response?.group ?? []));
    } catch (error) {
      if (!(error instanceof HuaweiApiError)) throw error;
      if (error.kind === 'no_data') return;
      if (error.kind !== 'out_of_range') throw error;
      // Part of the window is older than the readable history: halve it until
      // only the unreadable days are left out.
      if (window.start === window.end) return;
      const days = daysInRange(window.start, window.end);
      const middle = days[Math.floor((days.length - 1) / 2)]!;
      await read({ ...window, end: middle });
      await read({ ...window, start: addDays(middle, 1) });
    }
  };
  for (const window of dailyWindows(start, end, tz)) {
    await read(window);
  }
  return groups;
}

export interface ActivityWindowResult extends DayWindow {
  records: unknown[];
  deleted: unknown[];
  /** False when the window could not be read to its last page. */
  complete: boolean;
  /** True when more pages exist that were not read. */
  truncated?: boolean;
}

interface ActivityPage {
  activityRecord?: unknown[];
  deletedActivityRecord?: unknown[];
  hasMoreData?: boolean;
  cursor?: string;
}

export async function fetchActivityWindow(
  session: HuaweiSession,
  window: DayWindow,
  tz: string
): Promise<ActivityWindowResult> {
  const range = dayRangeToUtcRange(window.start, window.end, tz);
  const result: ActivityWindowResult = {
    ...window,
    records: [],
    deleted: [],
    complete: false,
  };
  // Dropped when the person did not grant the detail or route scope.
  let withDetails = true;
  let cursor: string | null = null;
  const seen = new Set<string>();
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params = new URLSearchParams({
      startTime: String(range.start.getTime()),
      endTime: String(Math.min(range.end.getTime(), Date.now())),
    });
    if (withDetails) {
      for (const type of HUAWEI_DETAIL_DATA_TYPES) {
        params.append('detailDataType', type);
      }
    }
    if (cursor) params.set('cursor', cursor);
    let response: ActivityPage;
    try {
      response = await session.get<ActivityPage>('/activityRecords', params);
    } catch (error) {
      if (!(error instanceof HuaweiApiError)) throw error;
      if (error.kind === 'permission' && withDetails) {
        withDetails = false;
        continue;
      }
      if (error.kind === 'no_data' || error.kind === 'out_of_range') {
        return result;
      }
      throw error;
    }
    result.records.push(...(response?.activityRecord ?? []));
    result.deleted.push(...(response?.deletedActivityRecord ?? []));
    cursor = response?.cursor || null;
    if (!response?.hasMoreData) {
      result.complete = true;
      return result;
    }
    // A missing or repeated cursor would loop; leave the window incomplete.
    if (!cursor || seen.has(cursor)) break;
    seen.add(cursor);
  }
  // More pages exist that were not read.
  result.truncated = true;
  return result;
}
