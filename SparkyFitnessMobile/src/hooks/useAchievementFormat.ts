import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLocalizedNumber } from '../localization';
import type { AchievementFormat } from '../utils/achievementCopy';
import {
  WATER_UNIT_LABELS,
  distanceFromKm,
  formatVolumeForUnit,
  volumeFromMl,
  weightFromKg,
} from '../utils/unitConversions';
import { usePreferences } from './usePreferences';

export function useAchievementFormat(): AchievementFormat {
  const { t } = useTranslation();
  const { preferences } = usePreferences();
  const distanceUnit =
    preferences?.default_distance_unit === 'miles' ? 'miles' : 'km';
  const weightUnit = preferences?.default_weight_unit === 'kg' ? 'kg' : 'lbs';
  const waterUnit = preferences?.water_display_unit ?? 'ml';
  return useMemo(() => {
    const number = (n: number, digits = 1) =>
      formatLocalizedNumber(n, { maximumFractionDigits: digits });
    const distanceLabel = distanceUnit === 'miles' ? 'mi' : 'km';
    return {
      number,
      distance: (km) =>
        `${number(distanceFromKm(km, distanceUnit))} ${distanceLabel}`,
      weight: (kg) => `${number(weightFromKg(kg, weightUnit))} ${weightUnit}`,
      pace: (perKm) => {
        const seconds = Math.round(
          (perKm * 60) / distanceFromKm(1, distanceUnit)
        );
        return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} /${distanceLabel}`;
      },
      water: (ml) =>
        `${formatVolumeForUnit(volumeFromMl(ml, waterUnit), waterUnit)} ${WATER_UNIT_LABELS[waterUnit] ?? waterUnit}`,
      hours: (hours) => {
        const minutes = Math.round(hours * 60);
        return t('achievements.hoursMinutes', {
          defaultValue: '{{hours}} h {{minutes}} min',
          hours: Math.floor(minutes / 60),
          minutes: minutes % 60,
        });
      },
    };
  }, [t, distanceUnit, weightUnit, waterUnit]);
}
