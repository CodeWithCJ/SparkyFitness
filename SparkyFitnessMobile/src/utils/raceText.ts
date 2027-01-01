import type { TFunction } from 'i18next';
import {
  formatRaceTime,
  raceStandardOf,
  type Race,
  type RaceBestDistance,
} from '@workspace/shared';
import { formatLocalizedNumber } from '../localization';
import { distanceFromKm } from './unitConversions';

type DistanceUnit = 'km' | 'miles';

export const raceUnitLabel = (t: TFunction, unit: DistanceUnit): string =>
  unit === 'miles'
    ? t('races.unit.miles', { defaultValue: 'mi' })
    : t('races.unit.km', { defaultValue: 'km' });

export const raceStandardName = (
  t: TFunction,
  standard: RaceBestDistance
): string =>
  ({
    '5k': t('races.distance.5k', { defaultValue: '5K' }),
    '10k': t('races.distance.10k', { defaultValue: '10K' }),
    half_marathon: t('races.distance.half', {
      defaultValue: 'Half marathon',
    }),
    marathon: t('races.distance.marathon', { defaultValue: 'Marathon' }),
  })[standard];

export const raceDistanceText = (
  t: TFunction,
  km: number,
  unit: DistanceUnit
): string => {
  const standard = raceStandardOf(km);
  return standard
    ? raceStandardName(t, standard)
    : `${formatLocalizedNumber(Math.round(distanceFromKm(km, unit) * 100) / 100)} ${raceUnitLabel(t, unit)}`;
};

export const raceName = (t: TFunction, race: Race): string =>
  race.name ?? t('races.unnamed', { defaultValue: 'Race' });

export const racePaceLabel = (
  t: TFunction,
  secondsPerKm: number,
  unit: DistanceUnit
): string =>
  `${formatRaceTime(Math.round(secondsPerKm / distanceFromKm(1, unit)))} /${raceUnitLabel(t, unit)}`;

export const raceSurfaceName = (
  t: TFunction,
  surface: Race['surface']
): string =>
  ({
    road: t('races.surface.road', { defaultValue: 'Road' }),
    trail: t('races.surface.trail', { defaultValue: 'Trail' }),
    track: t('races.surface.track', { defaultValue: 'Track' }),
  })[surface];
