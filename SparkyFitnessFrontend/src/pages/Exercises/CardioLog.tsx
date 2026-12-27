import { Input } from '@/components/ui/input';
import { DurationInput } from '@/components/DurationInput';
import { NumericInput } from '@/components/NumericInput';
import { Label } from '@/components/ui/label';
import { Timer, Flame, Route, Heart, Activity } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePreferences } from '@/contexts/PreferencesContext';
import { kcalFromEnergyInput, shownEnergyInput } from '@/utils/energyInput';
import {
  exerciseDistanceDecimals,
  exerciseDistanceUnitLabel,
  type ExerciseDistanceUnit,
} from '@workspace/shared';

interface CardioLogProps {
  durationMinutes: number | '';
  /** In `distanceUnit`. */
  distance: number | null | '';
  caloriesBurned: number | '';
  avgHeartRate: number | '';
  rpe: number | null | '';
  distanceUnit: ExerciseDistanceUnit;
  onDurationChange: (v: number | '') => void;
  onDistanceChange: (v: number | '') => void;
  onCaloriesChange: (v: number | '') => void;
  onAvgHeartRateChange: (v: number | '') => void;
  onRpeChange: (v: number | null | '') => void;
  /** A template or plan: only what can be planned (no calories, no heart rate). */
  simplified?: boolean;
}

export const CardioLog = ({
  durationMinutes,
  distance,
  caloriesBurned,
  avgHeartRate,
  rpe,
  distanceUnit,
  onDurationChange,
  onDistanceChange,
  onCaloriesChange,
  onAvgHeartRateChange,
  onRpeChange,
  simplified = false,
}: CardioLogProps) => {
  const { t } = useTranslation();
  // `caloriesBurned` is kcal; the field shows and takes the account's unit.
  const { energyUnit, getEnergyUnitString } = usePreferences();

  return (
    <div className="grid grid-cols-2 md:grid-cols-5 gap-3 py-2">
      <div className="flex flex-col gap-1.5">
        <Label className="text-[10px] text-muted-foreground uppercase font-bold flex items-center">
          <Timer className="h-3 w-3 mr-1 text-purple-500" />
          {t('workout.durationClock', 'Duration (m:ss)')}
        </Label>
        <DurationInput
          className="h-8 text-sm"
          aria-label={t('workout.durationClock', 'Duration (m:ss)')}
          seconds={durationMinutes === '' ? null : durationMinutes * 60}
          onSecondsChange={(v) => onDurationChange(v === null ? '' : v / 60)}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label className="text-[10px] text-muted-foreground uppercase font-bold flex items-center">
          <Route className="h-3 w-3 mr-1 text-blue-500" />
          {t('workout.distance2', 'Distance ({{distanceUnit}})', {
            distanceUnit: exerciseDistanceUnitLabel(distanceUnit),
          })}
        </Label>
        <NumericInput
          className="h-8 text-sm"
          decimals={exerciseDistanceDecimals(distanceUnit)}
          step={distanceUnit === 'm' ? 1 : 0.01}
          min={0}
          value={distance === '' ? null : distance}
          onValueChange={(v) => onDistanceChange(v ?? '')}
        />
      </div>

      {!simplified && (
        <>
          <div className="flex flex-col gap-1.5">
            <Label className="text-[10px] text-muted-foreground uppercase font-bold flex items-center">
              <Flame className="h-3 w-3 mr-1 text-orange-500" />
              {t('workout.calories', 'Calories')} (
              {getEnergyUnitString(energyUnit)})
            </Label>
            <Input
              className="h-8 text-sm"
              type="number"
              value={shownEnergyInput(caloriesBurned, energyUnit)}
              placeholder={t('workout.caloriesAuto', 'Auto')}
              onChange={(e) =>
                onCaloriesChange(
                  kcalFromEnergyInput(
                    e.target.value === '' ? '' : Number(e.target.value),
                    energyUnit
                  )
                )
              }
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-[10px] text-muted-foreground uppercase font-bold flex items-center">
              <Heart className="h-3 w-3 mr-1 text-red-500" />
              {t('workout.avgHr', 'Avg HR (bpm)')}
            </Label>
            <Input
              className="h-8 text-sm"
              type="number"
              value={avgHeartRate}
              onChange={(e) =>
                onAvgHeartRateChange(
                  e.target.value === '' ? '' : Number(e.target.value)
                )
              }
            />
          </div>
        </>
      )}

      <div className="flex flex-col gap-1.5">
        <Label className="text-[10px] text-muted-foreground uppercase font-bold flex items-center">
          <Activity className="h-3 w-3 mr-1 text-emerald-500" />
          {t('workout.rpe', 'RPE')}
        </Label>
        <Input
          className="h-8 text-sm"
          type="number"
          min="0"
          max="10"
          step="0.5"
          placeholder="1-10"
          value={rpe ?? ''}
          onChange={(e) =>
            onRpeChange(e.target.value === '' ? null : Number(e.target.value))
          }
        />
      </div>
    </div>
  );
};
