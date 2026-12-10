import {
  MIN_BASELINE_NIGHTS,
  median,
  skinTemperatureReadings,
} from '@workspace/shared';
import type { SkinTemperatureRow } from '../services/api/skinTemperatureApi';
import { addDays } from './dateUtils';

/** Nights before the wake day that make up the usual temperature. */
export const SKIN_TEMPERATURE_BASELINE_DAYS = 14;

/**
 * Where a night's reading came from: the source and, when it says so, the place
 * it was taken. Apple's wrist temperature and an overnight Body Temperature mean
 * are both `healthkit`, and they are not comparable.
 */
export type SkinTemperatureSource = string;

export interface NightSkinTemperature {
  /** The night's skin temperature in °C, when the source reports one. */
  celsius: number | null;
  /** How far the night was from the usual, in °C, when it can be told. */
  deviation: number | null;
  /** The source the values came from, to keep a trend on the same one. */
  source: SkinTemperatureSource;
}

/**
 * Skin temperature for the night that ended on `wakeDay`, unrounded: callers
 * convert the unit first and round for display after.
 *
 * A source that reports its own deviation (Polar) wins. Otherwise the deviation is
 * the night against the median of the earlier nights from the same source and
 * site, once there are `MIN_BASELINE_NIGHTS` of them in the
 * `SKIN_TEMPERATURE_BASELINE_DAYS` before it: sources and sites measure in
 * different places, so their absolute values are not comparable. Pass `source` to
 * read only that one (a trend stays on the source of the night it belongs to).
 */
export const nightSkinTemperature = (
  rows: SkinTemperatureRow[],
  wakeDay: string,
  source?: SkinTemperatureSource
): NightSkinTemperature | null => {
  const tonight = rows
    .filter((row) => row.entry_date === wakeDay)
    .flatMap(skinTemperatureReadings)
    .filter((reading) => source == null || reading.source === source);
  if (tonight.length === 0) return null;

  // Prefer a source that gives the most: a deviation, then a temperature.
  const best =
    tonight.find((reading) => reading.deviation != null) ?? tonight[0];
  const { celsius } = best;
  let deviation = best.deviation;

  if (deviation == null && celsius != null) {
    const baselineStart = addDays(wakeDay, -SKIN_TEMPERATURE_BASELINE_DAYS);
    const earlier = rows
      .filter(
        (row) => row.entry_date >= baselineStart && row.entry_date < wakeDay
      )
      .flatMap(skinTemperatureReadings)
      .filter((reading) => reading.source === best.source)
      .map((reading) => reading.celsius)
      .filter((value): value is number => value != null);
    if (earlier.length >= MIN_BASELINE_NIGHTS) {
      deviation = celsius - median(earlier);
    }
  }

  return { celsius, deviation, source: best.source };
};
