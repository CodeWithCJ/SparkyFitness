import type { PoolClient } from 'pg';

export const DEFAULT_DEMO_SEED_DAYS = 120;
export const MAX_DEMO_SEED_DAYS = 365;
export const DEMO_AI_SERVICE_NAME = 'Sparky Demo AI';

export type SeedSqlScalar = string | number | boolean | Date | null;
export type SeedSqlValue = SeedSqlScalar | readonly (string | number)[];

/**
 * Keeps the `[days]` argument inside the supported range and falls back to the
 * default for a missing or unusable value.
 */
export function normalizeSeedDays(days: number): number {
  if (!Number.isFinite(days)) return DEFAULT_DEMO_SEED_DAYS;
  return Math.min(MAX_DEMO_SEED_DAYS, Math.max(1, Math.round(days)));
}

/** FNV-1a, so every generated value is stable for the same seed string. */
export function hashString(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Deterministic pseudo-random number in [0, 1). */
export function unit(seed: string): number {
  return hashString(seed) / 0xffffffff;
}

/** Deterministic integer in [min, max], both ends included. */
export function intBetween(seed: string, min: number, max: number): number {
  return min + (hashString(seed) % (max - min + 1));
}

export function roundTo(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 0 = Sunday, 6 = Saturday, matching medication_schedules.days_of_week. */
export function dayOfWeek(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

export function atTime(day: string, time: string): Date {
  return new Date(`${day}T${time}:00Z`);
}

export function formatMinutes(minutesOfDay: number): string {
  const normalized = ((Math.round(minutesOfDay) % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/** 0 on the oldest generated day, 1 on today (or 1 for a single day). */
export function progressForOffset(offset: number, days: number): number {
  if (days <= 1) return 1;
  return (days - 1 - offset) / (days - 1);
}

export interface InsertRowsOptions {
  /** SQL cast per column, e.g. `::jsonb`. */
  casts?: readonly (string | null)[];
  suffix?: string;
  maxParams?: number;
}

/**
 * Inserts many rows in as few multi-row INSERT statements as the bind
 * parameter limit allows. Callers supply explicit UUIDs, so no RETURNING is
 * needed and unit-test mocks stay simple.
 */
export async function insertRows(
  client: PoolClient,
  table: string,
  columns: readonly string[],
  rows: readonly (readonly SeedSqlValue[])[],
  options: InsertRowsOptions = {}
): Promise<void> {
  if (rows.length === 0) return;
  const columnCount = columns.length;
  const batchSize = Math.max(
    1,
    Math.floor((options.maxParams ?? 1000) / columnCount)
  );
  for (let start = 0; start < rows.length; start += batchSize) {
    const batch = rows.slice(start, start + batchSize);
    const params: SeedSqlValue[] = [];
    const tuples: string[] = [];
    for (const row of batch) {
      if (row.length !== columnCount) {
        throw new Error(
          `insertRows(${table}): expected ${columnCount} values, got ${row.length}`
        );
      }
      const placeholders = row.map((value, index) => {
        params.push(value);
        return `$${params.length}${options.casts?.[index] ?? ''}`;
      });
      tuples.push(`(${placeholders.join(', ')})`);
    }
    const suffix = options.suffix ? ` ${options.suffix}` : '';
    await client.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${tuples.join(', ')}${suffix}`,
      params
    );
  }
}
