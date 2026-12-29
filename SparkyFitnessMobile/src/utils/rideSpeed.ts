import type { TFunction } from 'i18next';
import { formatLocalizedNumber } from '../localization';
import { formatPace } from './gpsRecording';

const SECONDS_PER_HOUR = 3600;

/**
 * A ride is read as speed, not pace. Takes the same seconds per km or mile a
 * pace does, so callers need no second calculation. Null where `formatPace`
 * would show nothing: no reading, or too slow to be moving.
 */
export function speedFromPace(secondsPerUnit: number | null): number | null {
  if (secondsPerUnit === null || !Number.isFinite(secondsPerUnit)) return null;
  if (secondsPerUnit <= 0 || secondsPerUnit > SECONDS_PER_HOUR) return null;
  return SECONDS_PER_HOUR / secondsPerUnit;
}

/** A speed to one decimal, or an em dash when there is none. */
export function formatSpeedNumber(speed: number | null): string {
  if (speed === null || !Number.isFinite(speed)) return '—';
  return formatLocalizedNumber(speed, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

export function speedUnitLabel(t: TFunction, unit: 'km' | 'miles'): string {
  return unit === 'miles'
    ? t('recordActivity.mph', { defaultValue: 'mph' })
    : t('recordActivity.kmh', { defaultValue: 'km/h' });
}

/**
 * How one activity's rate is shown: speed for a ride, pace for anything on
 * foot. `text` is the figure with its unit, as "24.0 km/h" or "5:00 /km".
 */
export function rateDisplay(
  t: TFunction,
  isRide: boolean,
  unit: 'km' | 'miles'
) {
  const unitLabel = isRide
    ? speedUnitLabel(t, unit)
    : t('recordActivity.perUnit', {
        defaultValue: '/{{unit}}',
        unit:
          unit === 'miles'
            ? t('recordActivity.unitMi', { defaultValue: 'mi' })
            : t('recordActivity.unitKm', { defaultValue: 'km' }),
      });
  const format = (secondsPerUnit: number | null): string =>
    isRide
      ? formatSpeedNumber(speedFromPace(secondsPerUnit))
      : formatPace(secondsPerUnit);
  return {
    unit: unitLabel,
    format,
    text: (secondsPerUnit: number | null): string =>
      `${format(secondsPerUnit)} ${unitLabel}`,
  };
}
