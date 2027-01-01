import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { toggleTrainingDay } from '@workspace/shared';
import WeekdayPicker from './WeekdayPicker';

interface PlanTrainingDaysProps {
  days: number[];
  onChange: (days: number[]) => void;
}

/** The weekdays a rotating workout plan is trained on; optional. */
const PlanTrainingDays: React.FC<PlanTrainingDaysProps> = ({
  days,
  onChange,
}) => {
  const { t } = useTranslation();
  return (
    <View className="bg-surface rounded-xl px-4 py-4 mt-4">
      <Text className="text-base font-semibold text-text-primary">
        {t('workoutPlans.trainingDays', {
          defaultValue: 'Training days (optional)',
        })}
      </Text>
      <WeekdayPicker
        days={days}
        onToggle={(day) => onChange(toggleTrainingDay(days, day))}
      />
      <Text className="text-sm text-text-secondary mt-2">
        {days.length > 0
          ? t('workoutPlans.trainingDaysSet', {
              defaultValue:
                'Coming sessions show on these days in the training calendar. A session you miss stays next.',
            })
          : t('workoutPlans.trainingDaysHint', {
              defaultValue:
                'Pick the days you plan to train to see coming sessions in the training calendar.',
            })}
      </Text>
    </View>
  );
};

export default PlanTrainingDays;
