import { useTranslation } from 'react-i18next';
import {
  formatRaceTime,
  raceStandardOf,
  type Race,
  type RaceBestDistance,
} from '@workspace/shared';
import { usePreferences } from '@/contexts/PreferencesContext';

export const KM_PER_MILE = 1.609344;

/** How the race log words distances, times, days and names. */
export const useRaceFormat = () => {
  const { t } = useTranslation();
  const { distanceUnit, formatDate } = usePreferences();
  const perUnit = distanceUnit === 'miles' ? KM_PER_MILE : 1;
  const unit =
    distanceUnit === 'miles'
      ? t('races.unit.miles', 'mi')
      : t('races.unit.km', 'km');

  const standardName = (standard: RaceBestDistance) =>
    ({
      '5k': t('races.distance.5k', '5K'),
      '10k': t('races.distance.10k', '10K'),
      half_marathon: t('races.distance.half', 'Half marathon'),
      marathon: t('races.distance.marathon', 'Marathon'),
    })[standard];

  const distance = (km: number) => {
    const standard = raceStandardOf(km);
    return standard
      ? standardName(standard)
      : `${Math.round((km / perUnit) * 100) / 100} ${unit}`;
  };

  return {
    unit,
    perUnit,
    standardName,
    distance,
    day: (day: string) => formatDate(day),
    name: (race: Race) => race.name ?? t('races.unnamed', 'Race'),
    pace: (secondsPerKm: number) =>
      `${formatRaceTime(Math.round(secondsPerKm * perUnit))} /${unit}`,
  };
};
