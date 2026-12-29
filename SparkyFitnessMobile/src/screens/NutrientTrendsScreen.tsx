import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useScreenHeader } from '../hooks/useScreenHeader';
import { getAppLocale, formatLocalizedNumber } from '../localization';
import { useNutritionTrends } from '../hooks/useNutritionTrends';
import { useFoodEntriesRange } from '../hooks/useFoodEntriesRange';
import { useToday } from '../hooks/useDeviceClock';
import {
  trendRangeBounds,
  trendRangeSegments,
  type TrendRange,
} from '../utils/trendRange';
import { addDays, formatDateLabel, formatShortDate } from '../utils/dateUtils';
import { formatNutrientAmount } from '../utils/nutrientLocalization';
import { nutrientSourceField } from '../utils/nutrientUtils';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import SegmentedControl from '../components/SegmentedControl';
import NutrientDayBreakdown from '../components/NutrientDayBreakdown';
import StatusView from '../components/StatusView';
import NutrientBarChart from '../components/NutrientBarChart';
import NutrientTopSourcesCard from '../components/NutrientTopSourcesCard';
import { formatTooltipDate } from '../components/charts/chartFormatting';
import type { FoodEntry } from '../types/foodEntries';
import type { RootStackScreenProps } from '../types/navigation';

type NutrientTrendsScreenProps = RootStackScreenProps<'NutrientTrends'>;

const NutrientTrendsScreen: React.FC<NutrientTrendsScreenProps> = ({
  route,
  navigation,
}) => {
  const { t } = useTranslation();
  const { nutrientKey, nutrientLabel, unit, goal, initialDay } = route.params;
  const today = useToday();
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding('stack');
  // The day the screen was opened for keeps its own segment, ahead of the ranges.
  const day = initialDay ?? today;
  const [view, setView] = useState<'day' | TrendRange>(
    initialDay ? 'day' : '7d'
  );
  const showsRange = view !== 'day';
  const range: TrendRange = view === 'day' ? '7d' : view;
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const handleViewChange = (next: 'day' | TrendRange) => {
    setView(next);
    setSelectedDay(null);
  };

  const dayLabel =
    day === today || day === addDays(today, -1)
      ? formatDateLabel(day, t, getAppLocale(), today)
      : formatShortDate(day, getAppLocale());

  const header = useScreenHeader({
    title: t('nutrientTrends.title', {
      defaultValue: '{{nutrient}} Trends',
      nutrient: nutrientLabel,
    }),
    left: { kind: 'back' },
  });

  const { data, isLoading, isError, includedDays } = useNutritionTrends({
    range,
    enabled: showsRange,
  });
  const { startDate, endDate } = trendRangeBounds(range, today);
  const activeDay =
    selectedDay && selectedDay >= startDate && selectedDay <= endDate
      ? selectedDay
      : null;
  const sources = useFoodEntriesRange({
    startDate,
    endDate,
    enabled: showsRange,
  });
  const handleViewEntry = (entry: FoodEntry) =>
    navigation.navigate('FoodEntryView', { entry });

  // Map historical trend data to extract values for this specific nutrient
  const chartData = useMemo(() => {
    const source = nutrientSourceField(nutrientKey);
    return data.map((item) => {
      const rawVal = item[source.key];
      const val =
        typeof rawVal === 'number' ? rawVal : parseFloat(String(rawVal)) || 0;
      return {
        day: item.date,
        value: source.toDisplay(val),
      };
    });
  }, [data, nutrientKey]);

  // Compute stats
  const stats = useMemo(() => {
    if (chartData.length === 0) {
      return { average: null, peak: 0, peakDay: '' };
    }

    const eligible = chartData.filter((_, index) => includedDays[index]);
    const sum = eligible.reduce((acc, point) => acc + point.value, 0);
    const average = eligible.length ? sum / eligible.length : null;

    let peak = 0;
    let peakDay = '';
    chartData.forEach((point) => {
      if (point.value > peak) {
        peak = point.value;
        peakDay = point.day;
      }
    });

    return { average, peak, peakDay };
  }, [chartData, includedDays]);

  const formattedPeakDay = useMemo(() => {
    if (!stats.peakDay) return '';
    const [year, month, d] = stats.peakDay.split('-').map(Number);
    const date = new Date(year, month - 1, d);
    return date.toLocaleDateString(getAppLocale(), {
      month: 'short',
      day: 'numeric',
    });
  }, [stats.peakDay]);

  const renderRange = () => {
    if (isLoading) return <StatusView inline loading />;

    if (isError) {
      return (
        <View className="justify-center items-center p-4">
          <Text className="text-text-primary text-base font-semibold mb-2">
            {t('nutrientTrends.states.loadFailed', {
              defaultValue: 'Failed to load trend data',
            })}
          </Text>
          <Text className="text-text-secondary text-sm text-center">
            {t('common.connectionRetry', {
              defaultValue: 'Please check your connection and try again.',
            })}
          </Text>
        </View>
      );
    }

    return (
      <>
        {/* Nutrient Intake Chart */}
        <NutrientBarChart
          data={chartData}
          isLoading={isLoading}
          isError={isError}
          range={range}
          nutrientLabel={nutrientLabel}
          unit={unit}
          goal={goal}
          includedDays={includedDays}
          onSelectDay={setSelectedDay}
          selectedDay={activeDay}
        />

        {/* Statistics Summary Card */}
        <View className="bg-surface rounded-xl p-4 mt-4 shadow-sm">
          <Text className="text-text-primary text-base font-bold mb-3">
            {t('nutrientTrends.labels.summary', {
              defaultValue: 'Summary Statistics',
            })}
          </Text>

          <Text className="text-xs text-text-secondary">
            {t('nutritionReport.coverage', {
              defaultValue:
                '{{included}} of {{total}} days averaged · Faded bars excluded',
              included: formatLocalizedNumber(
                includedDays.filter(Boolean).length
              ),
              total: formatLocalizedNumber(includedDays.length),
            })}
          </Text>
          <View className="flex-row justify-between py-2 border-b border-border-subtle">
            <Text className="text-text-secondary text-sm">
              {t('nutrientTrends.labels.dailyAverage', {
                defaultValue: 'Daily Average',
              })}
            </Text>
            <Text className="text-text-primary text-sm font-semibold">
              {stats.average == null
                ? '—'
                : `${formatLocalizedNumber(stats.average, { maximumFractionDigits: 1 })} ${unit}`}
            </Text>
          </View>

          <View className="flex-row justify-between py-2 border-b border-border-subtle">
            <Text className="text-text-secondary text-sm">
              {t('nutrientTrends.labels.highestDay', {
                defaultValue: 'Highest Intake Day',
              })}
            </Text>
            <View className="items-end">
              <Text className="text-text-primary text-sm font-semibold">
                {stats.peak % 1 !== 0
                  ? formatLocalizedNumber(stats.peak, {
                      maximumFractionDigits: 1,
                    })
                  : formatLocalizedNumber(stats.peak)}{' '}
                {unit}
              </Text>
              {formattedPeakDay ? (
                <Text className="text-text-muted text-xs mt-0.5">
                  {formattedPeakDay}
                </Text>
              ) : null}
            </View>
          </View>

          {goal && goal > 0 ? (
            <>
              <View className="flex-row justify-between py-2 border-b border-border-subtle">
                <Text className="text-text-secondary text-sm">
                  {t('nutrientTrends.labels.targetGoal', {
                    defaultValue: 'Target Daily Goal',
                  })}
                </Text>
                <Text className="text-text-primary text-sm font-semibold">
                  {formatNutrientAmount(goal)} {unit}
                </Text>
              </View>

              <View className="flex-row justify-between py-2">
                <Text className="text-text-secondary text-sm">
                  {t('nutrientTrends.labels.averageVsTarget', {
                    defaultValue: 'Average vs. Target',
                  })}
                </Text>
                <Text className="text-text-primary text-sm font-semibold">
                  {stats.average == null
                    ? '—'
                    : t('nutrientTrends.labels.percentOfGoal', {
                        defaultValue: '{{percent}}% of goal',
                        percent: Math.round((stats.average / goal) * 100),
                      })}
                </Text>
              </View>
            </>
          ) : null}
        </View>

        <NutrientTopSourcesCard
          entries={sources.data}
          isLoading={sources.isLoading}
          isError={sources.isError}
          nutrientKey={nutrientKey}
          nutrientLabel={nutrientLabel}
          unit={unit}
          selectedDay={activeDay}
          selectedDayLabel={activeDay ? formatTooltipDate(activeDay) : ''}
          onClearDay={() => setSelectedDay(null)}
          onViewEntry={handleViewEntry}
        />
      </>
    );
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 80 + activeWorkoutBarPadding,
        }}
        showsVerticalScrollIndicator={false}
      >
        {/* The opened day, then the ranges */}
        <View className="mb-4">
          <SegmentedControl
            segments={[
              { key: 'day' as const, label: dayLabel },
              ...trendRangeSegments(t),
            ]}
            activeKey={view}
            onSelect={handleViewChange}
          />
        </View>

        {view === 'day' ? (
          <NutrientDayBreakdown
            day={day}
            nutrientKey={nutrientKey}
            nutrientLabel={nutrientLabel}
            unit={unit}
            onViewEntry={handleViewEntry}
          />
        ) : (
          renderRange()
        )}
      </ScrollView>
    </View>
  );
};

export default NutrientTrendsScreen;
