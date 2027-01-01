import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import NutrientTopSourcesCard from './NutrientTopSourcesCard';
import StatusView from './StatusView';
import { useDailySummary } from '../hooks/useDailySummary';
import type { FoodEntry } from '../types/foodEntries';
import {
  formatNutrientAmount,
  formatNutrientGoalProgress,
} from '../utils/nutrientLocalization';
import {
  dayNutrient,
  daySupplementNutrient,
  nutrientSourceField,
} from '../utils/nutrientUtils';

interface NutrientDayBreakdownProps {
  /** `YYYY-MM-DD` */
  day: string;
  nutrientKey: string;
  nutrientLabel: string;
  unit: string;
  onViewEntry: (entry: FoodEntry) => void;
}

/**
 * One nutrient on one day: total, goal progress and what it came from. Read
 * from the day's summary, so it matches the Dashboard and Nutrition Details.
 */
const NutrientDayBreakdown: React.FC<NutrientDayBreakdownProps> = ({
  day,
  nutrientKey,
  nutrientLabel,
  unit,
  onViewEntry,
}) => {
  const { t } = useTranslation();
  const { summary, isLoading } = useDailySummary({ date: day });

  if (isLoading) return <StatusView inline loading />;

  if (!summary) {
    return (
      <View className="bg-surface rounded-xl p-4 shadow-sm">
        <Text className="text-text-primary text-base font-semibold mb-2">
          {t('nutrientTrends.day.loadFailed', {
            defaultValue: 'Failed to load this day',
          })}
        </Text>
        <Text className="text-text-secondary text-sm">
          {t('common.connectionRetry', {
            defaultValue: 'Please check your connection and try again.',
          })}
        </Text>
      </View>
    );
  }

  const { consumed, goal } = dayNutrient(summary, nutrientKey);

  return (
    <>
      <View className="bg-surface rounded-xl p-4 shadow-sm">
        <Text className="text-text-secondary text-sm font-medium mb-1">
          {nutrientLabel}
        </Text>
        <Text
          className="text-text-primary text-3xl font-bold"
          testID="nutrient-day-total"
        >
          {formatNutrientAmount(consumed)} {unit}
          {goal !== undefined && goal > 0 ? (
            <Text className="text-text-muted text-base font-medium">
              {` / ${formatNutrientAmount(goal)} ${unit}`}
            </Text>
          ) : null}
        </Text>
        {goal !== undefined && goal > 0 ? (
          <>
            <View className="h-2 rounded-full bg-progress-track overflow-hidden mt-3">
              <View
                className="h-2 rounded-full bg-accent-primary"
                style={{
                  width: `${Math.max(0, Math.min(100, (consumed / goal) * 100))}%`,
                }}
              />
            </View>
            <Text className="text-text-muted text-xs mt-2">
              {formatNutrientGoalProgress(t, consumed, goal, unit)}
            </Text>
          </>
        ) : null}
      </View>

      <NutrientTopSourcesCard
        entries={summary.foodEntries}
        supplementAmount={daySupplementNutrient(
          summary,
          nutrientSourceField(nutrientKey).key
        )}
        isLoading={false}
        isError={false}
        nutrientKey={nutrientKey}
        nutrientLabel={nutrientLabel}
        unit={unit}
        selectedDay={null}
        selectedDayLabel=""
        onViewEntry={onViewEntry}
      />
    </>
  );
};

export default NutrientDayBreakdown;
