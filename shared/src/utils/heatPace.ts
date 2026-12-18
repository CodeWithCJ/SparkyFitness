import type { IntervalPlan } from './runIntervals.ts';
import { normalizePaceBand, type PaceBand } from './paceTargets.ts';

/**
 * How much slower to run in heat and humidity, from the common coaching chart
 * that adds the air temperature and the dew point in °F. It is a coaching rule
 * of thumb, not a physiological model: it says roughly how much an easy or
 * steady pace slows, so pace ranges stay reachable on a hot, humid day.
 */

/** Upper end of each band of the temperature + dew point sum (°F) and its percent slower. */
const HEAT_PACE_BANDS: readonly { upTo: number; percent: number }[] = [
  { upTo: 100, percent: 0 },
  { upTo: 110, percent: 0.5 },
  { upTo: 120, percent: 1 },
  { upTo: 130, percent: 2 },
  { upTo: 140, percent: 3 },
  { upTo: 150, percent: 4.5 },
  { upTo: 160, percent: 6 },
  { upTo: 170, percent: 8 },
  { upTo: 180, percent: 10 },
];

/** Above this sum (°F) the chart says not to run to pace at all. */
export const HEAT_PACE_NO_TARGETS_ABOVE = 180;

export type HeatPaceAdjustment =
  | {
      kind: 'adjust';
      /** Percent slower; 0 when the air is cool or dry enough. */
      percent: number;
      /** Temperature plus dew point, °F. */
      sumF: number;
    }
  | {
      /** Too hot and humid for pace targets: run by heart rate or effort, or move the run. */
      kind: 'noPaceTargets';
      sumF: number;
    };

const celsiusToFahrenheit = (celsius: number): number => (celsius * 9) / 5 + 32;

/**
 * The chart's answer for an air temperature and a dew point in °C. Null when
 * either is not a number.
 */
export function heatPaceAdjustment(
  temperatureCelsius: number,
  dewPointCelsius: number
): HeatPaceAdjustment | null {
  if (
    !Number.isFinite(temperatureCelsius) ||
    !Number.isFinite(dewPointCelsius)
  ) {
    return null;
  }
  const sumF =
    Math.round(
      (celsiusToFahrenheit(temperatureCelsius) +
        celsiusToFahrenheit(dewPointCelsius)) *
        10
    ) / 10;
  const band = HEAT_PACE_BANDS.find((b) => sumF <= b.upTo);
  return band
    ? { kind: 'adjust', percent: band.percent, sumF }
    : { kind: 'noPaceTargets', sumF };
}

/**
 * Dew point (°C) from the air temperature (°C) and relative humidity (%), by
 * the Magnus formula (Alduchov and Eskridge constants). Null for a humidity
 * outside (0, 100] or a value that is not a number.
 */
export function dewPointFromHumidity(
  temperatureCelsius: number,
  relativeHumidityPercent: number
): number | null {
  if (
    !Number.isFinite(temperatureCelsius) ||
    !Number.isFinite(relativeHumidityPercent) ||
    relativeHumidityPercent <= 0 ||
    relativeHumidityPercent > 100
  ) {
    return null;
  }
  const a = 17.625;
  const b = 243.04;
  const gamma =
    Math.log(relativeHumidityPercent / 100) +
    (a * temperatureCelsius) / (b + temperatureCelsius);
  return Math.round(((b * gamma) / (a - gamma)) * 10) / 10;
}

/**
 * A pace range slowed by `percent` on both edges. Null when the slowed range
 * is no longer a usable one (`normalizePaceBand`).
 */
export function adjustPaceBandForHeat(
  band: PaceBand,
  percent: number
): PaceBand | null {
  if (!Number.isFinite(percent) || percent <= 0) {
    return normalizePaceBand(band);
  }
  const factor = 1 + percent / 100;
  return normalizePaceBand({
    minSecondsPerKm: band.minSecondsPerKm * factor,
    maxSecondsPerKm: band.maxSecondsPerKm * factor,
  });
}

/**
 * A plan with every step's pace range slowed for heat (after
 * `applyPaceTargets`). Heart-rate ranges are never touched, and neither is a
 * Zone 2 step, which is run by heart rate. A step whose slowed range is no
 * longer usable loses its pace range rather than keep one it cannot hold.
 * `noPaceTargets` drops every step's pace range, Zone 2 steps' included.
 */
export function adjustPlanPaceForHeat(
  plan: IntervalPlan,
  adjustment: HeatPaceAdjustment
): IntervalPlan {
  if (adjustment.kind === 'adjust' && adjustment.percent <= 0) return plan;
  return {
    ...plan,
    steps: plan.steps.map((step) => {
      if (!step.pace) return step;
      // A Zone 2 step is run by heart rate, so a percentage slowdown leaves
      // it alone; too hot for any pace target still drops its pace range.
      if (adjustment.kind === 'adjust' && step.effort === 'zone2') return step;
      const pace =
        adjustment.kind === 'adjust'
          ? adjustPaceBandForHeat(step.pace, adjustment.percent)
          : null;
      if (pace) return { ...step, pace };
      const { pace: _dropped, ...rest } = step;
      return rest;
    }),
  };
}
