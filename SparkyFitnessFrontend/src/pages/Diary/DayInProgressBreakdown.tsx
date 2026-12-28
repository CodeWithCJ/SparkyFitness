import { useTranslation } from 'react-i18next';
import type { DayInProgressBurn } from '@workspace/shared';
import { usePreferences } from '@/contexts/PreferencesContext';
import { getEnergyUnitString } from '@/utils/nutritionCalculations';

interface DayInProgressBreakdownProps {
  burn: DayInProgressBurn;
}

/**
 * How Device Projection built a day still in progress (#3933): the whole
 * day's resting burn, the workouts so far, and the everyday activity so far
 * or the usual amount, whichever is larger.
 */
export function DayInProgressBreakdown({ burn }: DayInProgressBreakdownProps) {
  const { t } = useTranslation();
  const { energyUnit, convertEnergy } = usePreferences();
  const energy = (kcal: number) =>
    `${Math.round(convertEnergy(kcal, 'kcal', energyUnit))} ${getEnergyUnitString(energyUnit)}`;
  const soFar = energy(burn.activity);
  const everydayHint =
    burn.activity >= burn.usualActivity
      ? t('exercise.dailyProgress.projectionEverydaySoFar', 'So far')
      : burn.usualActivitySource === 'history'
        ? t(
            'exercise.dailyProgress.projectionEverydayUsual',
            'Your usual, {{soFar}} so far',
            { soFar }
          )
        : t(
            'exercise.dailyProgress.projectionEverydayLevel',
            'Expected for your activity level, {{soFar}} so far',
            { soFar }
          );

  const rows = [
    {
      key: 'resting',
      label: t('exercise.dailyProgress.projectionResting', 'Resting, all day'),
      hint:
        burn.restingSource === 'device'
          ? t(
              'exercise.dailyProgress.projectionRestingDevice',
              'From your device'
            )
          : t('exercise.dailyProgress.projectionRestingBmr', 'Your BMR'),
      kcal: burn.resting,
    },
    ...(burn.workouts > 0
      ? [
          {
            key: 'workouts',
            label: t(
              'exercise.dailyProgress.projectionWorkouts',
              'Workouts so far'
            ),
            hint: null,
            kcal: burn.workouts,
          },
        ]
      : []),
    {
      key: 'everyday',
      label: t(
        'exercise.dailyProgress.projectionEveryday',
        'Everyday activity'
      ),
      hint: everydayHint,
      kcal: Math.max(burn.activity, burn.usualActivity),
    },
  ];

  return (
    <div
      className="pl-2 space-y-0.5 text-[11px] text-gray-500 dark:text-slate-400"
      data-testid="day-in-progress-breakdown"
    >
      {rows.map((row) => (
        <div key={row.key} data-testid={`day-in-progress-${row.key}`}>
          <div className="flex justify-between gap-2">
            <span>{row.label}</span>
            <span className="shrink-0">{energy(row.kcal)}</span>
          </div>
          {row.hint && <p className="text-[10px] opacity-75">{row.hint}</p>}
        </div>
      ))}
      {burn.deviceSoFar !== undefined && (
        <p className="text-orange-600 dark:text-orange-400">
          {t(
            'exercise.dailyProgress.projectionDeviceAhead',
            'Your device has already counted {{burned}}, so that is used instead.',
            { burned: energy(burn.deviceSoFar) }
          )}
        </p>
      )}
    </div>
  );
}
