import type { SkinTemperatureSample } from '../schemas/database/HealthMetricSamples.zod.ts';

/**
 * Where a night's skin temperature came from: the provider and, when the sample
 * says so, the place it was taken. Apple's wrist temperature and an overnight
 * Body Temperature mean are both `healthkit`, and they are not comparable.
 */
export type SkinTemperatureSource = string;

export interface SkinTemperatureReading {
  /** The night's skin temperature in °C, when the source reports one. */
  celsius: number | null;
  /** How far the night was from the source's own usual, in °C, when it says. */
  deviation: number | null;
  source: SkinTemperatureSource;
}

/** One stored day row of `skin_temperature` samples. */
export interface SkinTemperatureDayRow {
  source_provider: string;
  samples: readonly SkinTemperatureSample[];
}

export const skinTemperatureSourceKey = (
  provider: string,
  site: string | undefined
): SkinTemperatureSource => (site ? `${provider}:${site}` : provider);

/** The latest reading of each source (provider and site) in a day's row. */
export function skinTemperatureReadings(
  row: SkinTemperatureDayRow
): SkinTemperatureReading[] {
  const latest = new Map<SkinTemperatureSource, SkinTemperatureReading>();
  for (const sample of row.samples) {
    const celsius = sample.celsius ?? sample.temperature_celsius ?? null;
    const deviation = sample.deviation_celsius ?? null;
    if (celsius == null && deviation == null) continue;
    const source = skinTemperatureSourceKey(row.source_provider, sample.site);
    // Samples are in time order, so a later one replaces an earlier one.
    latest.set(source, { celsius, deviation, source });
  }
  return [...latest.values()];
}
