import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { WorkoutHeartRatePoint } from '@workspace/shared';
import { bpmText } from '../../utils/cardioSessionStats';
import HeartRateChart from './HeartRateChart';

interface HeartRateSummaryChartProps {
  data: readonly WorkoutHeartRatePoint[];
}

/** Lowest, average and highest heart rate of a workout above its graph. */
const HeartRateSummaryChart: React.FC<HeartRateSummaryChartProps> = ({
  data,
}) => {
  const { t } = useTranslation();
  if (data.length === 0) return null;

  const valid = data.filter((p) => Number.isFinite(p.bpm) && p.bpm > 0);
  const lowest =
    valid.length > 0
      ? valid.reduce((min, p) => Math.min(min, p.bpm), Infinity)
      : 0;
  const peak = data.reduce((max, p) => Math.max(max, p.bpm), 0);
  const average = data.reduce((sum, p) => sum + p.bpm, 0) / data.length;

  return (
    <>
      <View className="flex-row flex-wrap mb-2">
        {lowest > 0 ? (
          <Text className="text-text-secondary text-sm mr-4">
            {t('exerciseStatistics.cardio.minimum', {
              defaultValue: 'Min {{value}}',
              value: bpmText(t, lowest),
            })}
          </Text>
        ) : null}
        <Text className="text-text-secondary text-sm mr-4">
          {t('exerciseStatistics.cardio.average', {
            defaultValue: 'Avg {{value}}',
            value: bpmText(t, average),
          })}
        </Text>
        <Text className="text-text-secondary text-sm">
          {t('exerciseStatistics.cardio.peak', {
            defaultValue: 'Max {{value}}',
            value: bpmText(t, peak),
          })}
        </Text>
      </View>
      <HeartRateChart
        data={data}
        xAxisCaption={t('exerciseStatistics.cardio.minutesAxis', {
          defaultValue: 'Minutes from start',
        })}
      />
    </>
  );
};

export default HeartRateSummaryChart;
