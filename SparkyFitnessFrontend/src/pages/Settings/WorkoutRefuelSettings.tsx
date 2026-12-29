import { useTranslation } from 'react-i18next';
import {
  DEFAULT_WORKOUT_REFUEL_PERCENTAGE,
  formatWorkoutRefuelWeekly,
  WORKOUT_REFUEL_EXAMPLE,
  workoutRefuelChoices,
  workoutRefuelStatus,
  type WorkoutRefuelRules,
} from '@workspace/shared';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';

interface WorkoutRefuelSettingsProps {
  /** The calorie rules on screen, which decide whether refuel can apply. */
  rules: WorkoutRefuelRules;
  /** 0 is off. */
  percentage: number;
  onChange: (percentage: number) => void;
  weightUnit: string;
  /** Rounded in the person's energy unit, with the unit. */
  formatEnergy: (kcal: number) => string;
}

/** Adds part of the day's workouts to an adaptive calorie goal. */
export function WorkoutRefuelSettings({
  rules,
  percentage,
  onChange,
  weightUnit,
  formatEnergy,
}: WorkoutRefuelSettingsProps) {
  const { t, i18n } = useTranslation();
  const status = workoutRefuelStatus(rules);
  const on = percentage > 0;
  // The effect is shown before the switch is turned on, at the default.
  const shown = on ? percentage : DEFAULT_WORKOUT_REFUEL_PERCENTAGE;
  const weekly = formatWorkoutRefuelWeekly(shown, weightUnit, i18n?.language);
  const { workoutKcal, workoutsPerWeek } = WORKOUT_REFUEL_EXAMPLE;

  return (
    <div className="mb-4 rounded-lg border p-3 space-y-2">
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="workout-refuel">
          {t('calculationSettings.workoutRefuel.title', 'Workout refuel')}
        </Label>
        <Switch
          id="workout-refuel"
          checked={on}
          onCheckedChange={(checked) =>
            onChange(checked ? DEFAULT_WORKOUT_REFUEL_PERCENTAGE : 0)
          }
          aria-describedby="workout-refuel-hint"
        />
      </div>
      <p id="workout-refuel-hint" className="text-sm text-muted-foreground">
        {t(
          'calculationSettings.workoutRefuel.hint',
          "Adds part of the day's logged workouts to your calorie goal, as carbs. Your watch's all-day active calories are not counted. Changes apply from today; earlier days keep their setting."
        )}
      </p>
      {on && (
        <div className="flex items-center gap-3">
          <Label htmlFor="workout-refuel-percentage" className="text-sm">
            {t(
              'calculationSettings.workoutRefuel.amount',
              'How much to add back'
            )}
          </Label>
          <Select
            value={String(percentage)}
            onValueChange={(value) => onChange(Number(value))}
          >
            <SelectTrigger id="workout-refuel-percentage" className="w-24">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {workoutRefuelChoices(percentage).map((choice) => (
                <SelectItem key={choice} value={String(choice)}>
                  {choice}%
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {status === 'active' ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="workout-refuel-effect"
        >
          {t(
            'calculationSettings.workoutRefuel.effect',
            'Example: with {{workouts}} workouts of {{workout}} a week, {{percentage}}% adds {{added}} on each workout day. Eating it means losing about {{rate}} {{rateUnit}} less a week.',
            {
              workouts: workoutsPerWeek,
              workout: formatEnergy(workoutKcal),
              percentage: shown,
              added: formatEnergy((workoutKcal * shown) / 100),
              rate: weekly.amount,
              rateUnit: weekly.unit,
            }
          )}
        </p>
      ) : (
        <p
          className="text-sm text-amber-700 dark:text-amber-400"
          data-testid="workout-refuel-status"
        >
          {status === 'paused_cycling'
            ? t(
                'calculationSettings.workoutRefuel.pausedCycling',
                'Paused while calorie cycling is on, because cycling already gives some days more.'
              )
            : t(
                'calculationSettings.workoutRefuel.unavailable',
                'This does nothing with your current settings. It works with Adaptive goals; Dynamic, Percentage and Device goals already add activity, and Fixed goals stay the same.'
              )}
        </p>
      )}
    </div>
  );
}
