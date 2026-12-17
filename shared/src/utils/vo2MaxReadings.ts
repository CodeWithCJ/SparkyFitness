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
 * else one daily metrics row does (see `pickDailyRow`).
 */

/** The custom measurement category health sync files VO2 max under. */
export const VO2_MAX_CUSTOM_CATEGORY = 'vo2_max';

/**
 * A custom measurement as `/measurements/custom-measurements-range` sends it:
 * the day and time arrive as `date` / `timestamp` (and, from newer servers,
 * also as `entry_date` / `entry_timestamp`). Either spelling is read, and an
 * entry with no day is skipped so one bad row cannot fail the whole chart.
 */
export interface Vo2MaxCustomEntry {
  entry_date?: string | null;
  date?: string | null;
  entry_timestamp?: string | null;
  timestamp?: string | null;
  value: number | string;
}

export interface Vo2MaxDailyRow {
  entry_date: string;
  vo2_max: number | string | null;
  /** The provider the row belongs to; rows of one day differ by it. */
  source_provider?: string | null;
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

interface DailyCandidate {
  day: string;
  value: number;
  source: string;
  /** Same value as this source's previous reading: likely carried forward. */
  carried: boolean;
}

/**
 * One value per day from the daily metrics rows. The endpoint returns a row
 * per source and day, and fills a row's missing VO2 max with that source's
 * latest earlier reading without saying so. A row whose value equals the same
 * source's previous reading is therefore treated as carried forward, and a
 * fresh reading on the day wins over it. Ties go to the source whose name
 * sorts first, so the result never depends on the order rows arrive in. A
 * source's first row in the window counts as fresh: whether it was carried in
 * from before the window cannot be told.
 */
function pickDailyRows(rows: readonly Vo2MaxDailyRow[]): Map<string, number> {
  const bySource = new Map<string, DailyCandidate[]>();
  for (const row of rows) {
    const value = positiveNumber(row.vo2_max);
    if (value === null || typeof row.entry_date !== 'string') continue;
    const source = row.source_provider ?? '';
    const list = bySource.get(source) ?? [];
    list.push({
      day: row.entry_date.slice(0, 10),
      value,
      source,
      carried: false,
    });
    bySource.set(source, list);
  }

  const candidates: DailyCandidate[] = [];
  for (const list of bySource.values()) {
    list.sort((a, b) => a.day.localeCompare(b.day));
    list.forEach((candidate, i) => {
      const previous = list[i - 1];
      candidate.carried =
        previous !== undefined && previous.value === candidate.value;
      candidates.push(candidate);
    });
  }
  candidates.sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      Number(a.carried) - Number(b.carried) ||
      a.source.localeCompare(b.source)
  );

  const picked = new Map<string, number>();
  for (const candidate of candidates) {
    if (!picked.has(candidate.day)) picked.set(candidate.day, candidate.value);
  }
  return picked;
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
    const rawDay = entry.entry_date ?? entry.date;
    if (typeof rawDay !== 'string' || rawDay === '') continue;
    const day = rawDay.slice(0, 10);
    const at = entry.entry_timestamp ?? entry.timestamp ?? '';
    const seen = latestCustom.get(day);
    if (!seen || at >= seen.at) latestCustom.set(day, { at, value });
  }

  const byDay = new Map<string, number>();
  for (const [day, { value }] of latestCustom) byDay.set(day, value);
  for (const [day, value] of pickDailyRows(daily ?? [])) {
    if (!byDay.has(day)) byDay.set(day, value);
  }

  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, value]) => ({ day, value }));
}
