/**
 * One VO2 max reading per day, from the two places a reading can be filed. The
 * single place that rule lives: web and mobile never keep their own copy.
 *
 * - Phone health sync (Apple Health, Health Connect) files a `vo2_max` custom
 *   measurement, and also copies it onto `daily_health_metrics`; readings
 *   synced before that copy only exist as custom measurements.
 * - Providers such as Garmin fill `daily_health_metrics` directly.
 *
 * The metrics endpoint carries each source's last reading forward onto later
 * days, so a day can hold a stale value next to a fresh one. Readings are
 * therefore never averaged: the custom measurement wins on a day that has one,
 * else the first daily metrics row with a reading.
 */

/** The custom measurement category health sync files VO2 max under. */
export const VO2_MAX_CUSTOM_CATEGORY = 'vo2_max';

export interface Vo2MaxCustomEntry {
  entry_date: string;
  entry_timestamp?: string | null;
  value: number | string;
}

export interface Vo2MaxDailyRow {
  entry_date: string;
  vo2_max: number | string | null;
}

export interface Vo2MaxDayReading {
  /** Calendar day, YYYY-MM-DD. */
  day: string;
  value: number;
}

function positiveNumber(
  raw: number | string | null | undefined
): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * The readings to chart, oldest day first. On a day with several custom
 * measurements the latest one wins; without a timestamp the later entry does.
 */
export function dailyVo2MaxReadings(
  custom: readonly Vo2MaxCustomEntry[] | undefined,
  daily: readonly Vo2MaxDailyRow[] | undefined
): Vo2MaxDayReading[] {
  const latestCustom = new Map<string, { at: string; value: number }>();
  for (const entry of custom ?? []) {
    const value = positiveNumber(entry.value);
    if (value === null) continue;
    const day = entry.entry_date.slice(0, 10);
    const at = entry.entry_timestamp ?? '';
    const seen = latestCustom.get(day);
    if (!seen || at >= seen.at) latestCustom.set(day, { at, value });
  }

  const byDay = new Map<string, number>();
  for (const [day, { value }] of latestCustom) byDay.set(day, value);
  for (const row of daily ?? []) {
    const value = positiveNumber(row.vo2_max);
    if (value === null) continue;
    const day = row.entry_date.slice(0, 10);
    if (!byDay.has(day)) byDay.set(day, value);
  }

  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, value]) => ({ day, value }));
}
