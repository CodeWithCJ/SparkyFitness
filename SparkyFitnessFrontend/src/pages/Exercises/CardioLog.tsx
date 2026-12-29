import { Input } from '@/components/ui/input';
import { DurationInput } from '@/components/DurationInput';
import { NumericInput } from '@/components/NumericInput';
import { Label } from '@/components/ui/label';
import { Timer, Gauge, Flame, Route, Heart, Activity } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePreferences } from '@/contexts/PreferencesContext';
import { kcalFromEnergyInput, shownEnergyInput } from '@/utils/energyInput';
import {
  TARGET_PACE_MAX,
  TARGET_RPE_MAX,
  TARGET_RPE_MIN,
  cardioPaceUnit,
  exerciseDistanceDecimals,
  exerciseDistanceUnitLabel,
  paceFromSecondsPerKm,
  paceToSecondsPerKm,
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
  /** `simplified` only: target pace in seconds per km, and target RPE. */
  targetPace?: number | null;
  targetRpe?: number | null;
  onTargetPaceChange?: (secondsPerKm: number | null) => void;
  onTargetRpeChange?: (v: number | null) => void;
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
  targetPace = null,
  targetRpe = null,
  onTargetPaceChange,
  onTargetRpeChange,
}: CardioLogProps) => {
  const { t } = useTranslation();
  // `caloriesBurned` is kcal; the field shows and takes the account's unit.
  const {
    energyUnit,
    getEnergyUnitString,
    distanceUnit: accountUnit,
  } = usePreferences();
  const paceUnit = cardioPaceUnit(distanceUnit, accountUnit);
  const paceLabel = t('workout.targetPace', 'Target pace (m:ss /{{unit}})', {
    unit: exerciseDistanceUnitLabel(paceUnit),
  });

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

      {simplified ? (
        <>
          <div className="flex flex-col gap-1.5">
            <Label className="text-[10px] text-muted-foreground uppercase font-bold flex items-center">
              <Gauge className="h-3 w-3 mr-1 text-amber-500" />
              {paceLabel}
            </Label>
            <DurationInput
              className="h-8 text-sm"
              aria-label={paceLabel}
              seconds={
                targetPace === null
                  ? null
                  : paceFromSecondsPerKm(targetPace, paceUnit)
              }
              onSecondsChange={(v) => {
                // A pace of 0:00 is no pace; one over the limit is not taken,
                // since the server refuses it.
                const pace = v ? paceToSecondsPerKm(v, paceUnit) : null;
                if (pace === null || pace <= TARGET_PACE_MAX) {
                  onTargetPaceChange?.(pace);
                }
              }}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-[10px] text-muted-foreground uppercase font-bold flex items-center">
              <Activity className="h-3 w-3 mr-1 text-emerald-500" />
              {t('workout.targetRpe', 'Target RPE')}
            </Label>
            <Input
              className="h-8 text-sm"
              type="number"
              min={TARGET_RPE_MIN}
              max={TARGET_RPE_MAX}
              step="0.5"
              placeholder="1-10"
              aria-label={t('workout.targetRpe', 'Target RPE')}
              value={targetRpe ?? ''}
              onChange={(e) => {
                const value =
                  e.target.value === '' ? null : Number(e.target.value);
                // Out of range is not taken, since the server refuses it.
                if (
                  value === null ||
                  (value >= TARGET_RPE_MIN && value <= TARGET_RPE_MAX)
                ) {
                  onTargetRpeChange?.(value);
                }
              }}
            />
          </div>
        </>
      ) : (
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
      )}
    </div>
  );
};
