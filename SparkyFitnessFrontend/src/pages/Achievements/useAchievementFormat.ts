import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { usePreferences } from '@/contexts/PreferencesContext';
import { convertMlToSelectedUnit } from '@/utils/nutritionCalculations';
import { kgToStonesLbs } from '@/utils/unitConversions';
import type { AchievementFormat } from './achievementCopy';

export function useAchievementFormat(): AchievementFormat {
  const { t, i18n } = useTranslation();
  const {
    weightUnit,
    distanceUnit,
    convertWeight,
    convertDistance,
    water_display_unit: waterUnit,
  } = usePreferences();
  return useMemo(() => {
    const number = (n: number, digits = 1) =>
      n.toLocaleString(i18n.language, { maximumFractionDigits: digits });
    const distanceLabel = distanceUnit === 'miles' ? 'mi' : 'km';
    return {
      number,
      distance: (km) =>
        `${number(convertDistance(km, 'km', distanceUnit))} ${distanceLabel}`,
      weight: (kg) => {
        if (weightUnit === 'st_lbs') {
          const { stones, lbs } = kgToStonesLbs(kg);
          return `${number(stones)} st ${number(lbs)} lbs`;
        }
        return `${number(convertWeight(kg, 'kg', weightUnit))} ${weightUnit}`;
      },
      pace: (perKm) => {
        const seconds = Math.round(
          (perKm * 60) / convertDistance(1, 'km', distanceUnit)
        );
        return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} /${distanceLabel}`;
      },
      water: (ml) =>
        `${number(convertMlToSelectedUnit(ml, waterUnit), waterUnit === 'ml' ? 0 : 1)} ${waterUnit === 'liter' ? 'L' : waterUnit}`,
      hours: (hours) => {
        const minutes = Math.round(hours * 60);
        return t('achievements.hoursMinutes', '{{hours}} h {{minutes}} min', {
          hours: Math.floor(minutes / 60),
          minutes: minutes % 60,
        });
      },
    };
  }, [
    i18n.language,
    t,
    weightUnit,
    distanceUnit,
    waterUnit,
    convertWeight,
    convertDistance,
  ]);
}
