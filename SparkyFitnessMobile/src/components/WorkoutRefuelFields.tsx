import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import {
  DEFAULT_WORKOUT_REFUEL_PERCENTAGE,
  formatWorkoutRefuelWeekly,
  WORKOUT_REFUEL_EXAMPLE,
  workoutRefuelChoices,
  workoutRefuelStatus,
  type EnergyUnit,
  type WorkoutRefuelRules,
} from '@workspace/shared';
import { formatLocalizedNumber } from '../localization/i18n';
import { energyUnitLabel, formatEnergyNumber } from '../utils/energyUnit';
import SegmentedControl from './SegmentedControl';
import { SettingsTarget } from './SettingsTarget';
import Switch from './ui/Switch';

interface WorkoutRefuelFieldsProps {
  /** The saved calorie rules, which decide whether refuel can apply. */
  rules: WorkoutRefuelRules;
  /** 0 is off. */
  percentage: number;
  weightUnit?: string;
  energyUnit: EnergyUnit;
  onSave: (percentage: number) => void;
}

/** Adds part of the day's workouts to an adaptive calorie goal. */
const WorkoutRefuelFields: React.FC<WorkoutRefuelFieldsProps> = ({
  rules,
  percentage,
  weightUnit,
  energyUnit,
  onSave,
}) => {
  const { t, i18n } = useTranslation();
  const status = workoutRefuelStatus(rules);
  const on = percentage > 0;
  // The effect is shown before the switch is turned on, at the default.
  const shown = on ? percentage : DEFAULT_WORKOUT_REFUEL_PERCENTAGE;
  const weekly = formatWorkoutRefuelWeekly(shown, weightUnit, i18n?.language);
  const { workoutKcal, workoutsPerWeek } = WORKOUT_REFUEL_EXAMPLE;
  const title = t('calorieSettings.workoutRefuel.title', {
    defaultValue: 'Workout refuel',
  });

  const weeklyUnit =
    weekly.unit === 'kg'
      ? t('calorieSettings.weeklyGoal.kilograms', { defaultValue: 'kg' })
      : t('calorieSettings.weeklyGoal.pounds', { defaultValue: 'lb' });

  return (
    <SettingsTarget id="workoutRefuel">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="flex-1 text-base font-semibold text-text-primary">
          {title}
        </Text>
        <Switch
          value={on}
          onValueChange={(value) =>
            onSave(value ? DEFAULT_WORKOUT_REFUEL_PERCENTAGE : 0)
          }
          accessibilityLabel={title}
        />
      </View>
      <Text className="text-sm text-text-secondary mt-1">
        {t('calorieSettings.workoutRefuel.hint', {
          defaultValue:
            "Adds part of the day's logged workouts to your calorie goal, as carbs. Your watch's all-day active calories are not counted. Changes apply from today; earlier days keep their setting.",
        })}
      </Text>
      {on && (
        <View className="mt-3 gap-2">
          <Text className="text-sm font-semibold text-text-primary">
            {t('calorieSettings.workoutRefuel.amount', {
              defaultValue: 'How much to add back',
            })}
          </Text>
          <SegmentedControl<string>
            segments={workoutRefuelChoices(percentage).map((choice) => ({
              key: String(choice),
              label: formatLocalizedNumber(choice / 100, { style: 'percent' }),
            }))}
            activeKey={String(percentage)}
            onSelect={(key) => {
              if (Number(key) !== percentage) onSave(Number(key));
            }}
          />
        </View>
      )}
      {status === 'active' ? (
        <Text
          className="text-sm text-text-secondary mt-2"
          testID="workout-refuel-effect"
        >
          {t('calorieSettings.workoutRefuel.effect', {
            defaultValue:
              'Example: with {{workouts}} workouts of {{workout}} {{unit}} a week, {{percentage}}% adds {{added}} {{unit}} on each workout day. Eating it means losing about {{rate}} {{rateUnit}} less a week.',
            workouts: workoutsPerWeek,
            workout: formatEnergyNumber(workoutKcal, energyUnit),
            unit: energyUnitLabel(energyUnit, t),
            percentage: shown,
            added: formatEnergyNumber((workoutKcal * shown) / 100, energyUnit),
            rate: weekly.amount,
            rateUnit: weeklyUnit,
          })}
        </Text>
      ) : (
        <View className="bg-bg-warning rounded-xl p-3 mt-2">
          <Text
            className="text-sm text-text-warning"
            testID="workout-refuel-status"
          >
            {status === 'paused_cycling'
              ? t('calorieSettings.workoutRefuel.pausedCycling', {
                  defaultValue:
                    'Paused while calorie cycling is on, because cycling already gives some days more.',
                })
              : t('calorieSettings.workoutRefuel.unavailable', {
                  defaultValue:
                    'This does nothing with your current settings. It works with Adaptive goals; Dynamic, Percentage and Device goals already add activity, and Fixed goals stay the same.',
                })}
          </Text>
        </View>
      )}
    </SettingsTarget>
  );
};

export default WorkoutRefuelFields;
