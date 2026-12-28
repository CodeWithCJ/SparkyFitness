import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';
import type { Maintenance } from '@workspace/shared';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { usePreferences } from '@/contexts/PreferencesContext';
import { getEnergyUnitString } from '@/utils/nutritionCalculations';

interface MaintenanceLineProps {
  maintenance: Maintenance;
}

/**
 * What's left to maintenance, shown next to what's left to target (#3933):
 * the day's whole expected burn minus what's eaten.
 */
export function MaintenanceLine({ maintenance }: MaintenanceLineProps) {
  const { t } = useTranslation();
  const { energyUnit, convertEnergy } = usePreferences();
  const energyUnitString = getEnergyUnitString(energyUnit);
  const energy = (kcal: number) =>
    Math.round(convertEnergy(kcal, 'kcal', energyUnit));
  const value = energy(Math.abs(maintenance.remaining));

  const line =
    maintenance.remaining < 0
      ? t(
          'exercise.dailyProgress.maintenanceOver',
          '{{value}} {{energyUnit}} over maintenance',
          { value, energyUnit: energyUnitString }
        )
      : maintenance.isPartialDay
        ? t(
            'exercise.dailyProgress.maintenanceLeft',
            '{{value}} {{energyUnit}} left to maintenance',
            { value, energyUnit: energyUnitString }
          )
        : t(
            'exercise.dailyProgress.maintenanceUnder',
            '{{value}} {{energyUnit}} under maintenance',
            { value, energyUnit: energyUnitString }
          );
  const about =
    maintenance.source === 'adaptive'
      ? t(
          'exercise.dailyProgress.maintenanceAboutAdaptive',
          'Maintenance is your Adaptive TDEE, {{maintenance}} {{energyUnit}}, worked out from your weight trend and what you log. Eating that much should keep your weight steady.',
          {
            maintenance: energy(maintenance.calories),
            energyUnit: energyUnitString,
          }
        )
      : t(
          'exercise.dailyProgress.maintenanceAboutDay',
          'Maintenance is your burn for the whole day, {{maintenance}} {{energyUnit}}: resting burn, workouts and everyday activity. Eating that much should keep your weight steady.',
          {
            maintenance: energy(maintenance.calories),
            energyUnit: energyUnitString,
          }
        );

  return (
    <div
      className="flex items-center justify-center gap-1 text-xs text-gray-600 dark:text-slate-300"
      data-testid="maintenance-line"
    >
      <span>{line}</span>
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex items-center justify-center cursor-help text-gray-400"
            aria-label={t(
              'exercise.dailyProgress.maintenanceInfoLabel',
              'About maintenance'
            )}
          >
            <Info className="w-3.5 h-3.5" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-64 text-xs leading-relaxed">
          {about}
        </PopoverContent>
      </Popover>
    </div>
  );
}
