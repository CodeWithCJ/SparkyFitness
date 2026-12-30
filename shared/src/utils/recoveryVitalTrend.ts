import type { z } from 'zod';
import { convertTemperature, type TemperatureUnit } from './temperatureUnit.ts';
import type { recoveryNightInputsSchema } from '../schemas/database/RecoveryV4MorningSnapshots.zod.ts';

export const recoveryVitalUnits = {
  hrv: 'ms',
  rhr: 'bpm',
  resp: '/min',
  spo2: '%',
  wrist: '°C',
} as const;

export type RecoveryVital = keyof typeof recoveryVitalUnits;

type Reading = {
  source?: string | null;
  nightInputs?: z.infer<typeof recoveryNightInputsSchema>;
};

type Night = Reading & {
  date: string;
  morning?: { state: 'fixed' | 'provisional' | 'historical'; point?: Reading };
};

function reading(
  row: Night,
  vital: RecoveryVital,
  temperatureUnit: TemperatureUnit
) {
  const basis = row.morning?.state === 'fixed' ? row.morning.point : row;
  const inputs = basis?.nightInputs;
  const raw = inputs?.[vital];
  const value =
    raw != null && Number.isFinite(raw)
      ? vital === 'spo2' && raw > 0 && raw <= 1
        ? raw * 100
        : vital === 'wrist'
          ? convertTemperature(raw, temperatureUnit)
          : raw
      : null;
  const range = inputs?.ranges?.[vital];
  const reference =
    vital === 'wrist' && range
      ? {
          low: convertTemperature(range.low, temperatureUnit),
          high: convertTemperature(range.high, temperatureUnit),
        }
      : range;
  return {
    date: row.date,
    value,
    source: basis?.source ?? null,
    fallbackDate:
      vital === 'resp' || vital === 'spo2'
        ? inputs?.dailyFallback?.[vital]?.date
        : undefined,
    reference,
  };
}

export function recoveryVitalTrend(
  rows: readonly Night[],
  vital: RecoveryVital,
  temperatureUnit: TemperatureUnit = 'celsius'
) {
  const days = [...rows]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((row) => reading(row, vital, temperatureUnit));
  const latest = [...days]
    .reverse()
    .find((day) => day.value !== null && day.source);
  const points = days.map((day) => ({
    ...day,
    value:
      latest &&
      day.source?.toLowerCase() === latest.source?.toLowerCase() &&
      Boolean(day.fallbackDate) === Boolean(latest.fallbackDate)
        ? day.value
        : null,
  }));
  const reference = latest?.reference;
  const values = points.flatMap(({ value }) => (value == null ? [] : [value]));
  if (reference) values.push(reference.low, reference.high);
  const low = values.length ? Math.min(...values) : 0;
  const high = values.length ? Math.max(...values) : 1;
  const padding = Math.max((high - low) * 0.14, vital === 'wrist' ? 0.1 : 0.5);

  return {
    latest,
    points,
    reference,
    domain: [low - padding, high + padding] as [number, number],
  };
}

/** A newer row can remove a saved morning, so keep its score and inputs together. */
export function latestRecoveryRowsByDate<Row extends { date: string }>(
  ranges: readonly {
    rows?: readonly Row[];
    dataUpdatedAt: number;
  }[]
) {
  const latest = new Map<string, Row>();
  const newestFirst = [...ranges].sort(
    (a, b) => b.dataUpdatedAt - a.dataUpdatedAt
  );
  for (const { rows } of newestFirst) {
    for (const row of rows ?? []) {
      if (!latest.has(row.date)) latest.set(row.date, row);
    }
  }
  return latest;
}
