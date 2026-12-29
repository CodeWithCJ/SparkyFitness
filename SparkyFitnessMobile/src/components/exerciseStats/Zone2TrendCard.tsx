import React, { useState } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  HEART_RATE_ZONE_COLORS,
  type Zone2TrendResponse,
} from '@workspace/shared';
import { getAppLocale } from '../../localization';

interface Zone2TrendCardProps {
  trend: Zone2TrendResponse | undefined;
}

const BAR_AREA_HEIGHT = 72;

/**
 * The share of each week's running spent in heart rate zone 2, one bar per
 * week. Shown only when a run in the window could be measured. Tap a bar to
 * read that week's split; the latest week is shown until then.
 */
const Zone2TrendCard: React.FC<Zone2TrendCardProps> = ({ trend }) => {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<string | null>(null);
  const latest = trend?.weeks.filter((week) => week.runs > 0).at(-1);
  if (!trend?.range || !latest) return null;
  const shown =
    trend.weeks.find((week) => week.weekStart === picked && week.runs > 0) ??
    latest;

  const dayLabel = (day: string) =>
    new Date(
      Number(day.slice(0, 4)),
      Number(day.slice(5, 7)) - 1,
      Number(day.slice(8, 10))
    ).toLocaleDateString(getAppLocale(), { month: 'short', day: 'numeric' });

  const weekText = (week: Zone2TrendResponse['weeks'][number]) =>
    t('exerciseStatistics.cardio.zone2Trend.latest', {
      defaultValue:
        'Week of {{week}}: {{inZone}}% in Zone 2, {{above}}% above, {{below}}% below',
      week: dayLabel(week.weekStart),
      inZone: week.inZonePercent,
      above: week.abovePercent,
      below: week.belowPercent,
    });

  return (
    <View className="bg-surface rounded-xl p-4 mb-4" testID="zone2-trend">
      <Text className="text-text-primary text-base font-bold mb-1">
        {t('exerciseStatistics.cardio.zone2Trend.title', {
          defaultValue: 'Running in Zone 2, last 12 weeks',
        })}
      </Text>
      <Text className="text-text-primary text-2xl font-bold">
        {shown.inZonePercent}%
      </Text>
      <Text className="text-text-secondary text-xs mb-3">
        {weekText(shown)}
      </Text>
      <View
        className="flex-row"
        style={{ height: BAR_AREA_HEIGHT }}
        accessibilityLabel={t(
          'exerciseStatistics.cardio.zone2Trend.chartA11y',
          {
            defaultValue:
              'Share of running in Zone 2 for each of the last 12 weeks',
          }
        )}
      >
        {trend.weeks.map((week) => {
          const measured = week.inZonePercent !== null;
          return (
            <TouchableOpacity
              key={week.weekStart}
              // The full-height track is 100%, so a bar reads as a share.
              className="flex-1 mx-0.5 rounded justify-end overflow-hidden bg-progress-track"
              activeOpacity={0.7}
              disabled={!measured}
              onPress={() => setPicked(week.weekStart)}
              accessibilityRole="button"
              accessibilityLabel={measured ? weekText(week) : undefined}
              accessibilityState={{
                selected: week.weekStart === shown.weekStart,
              }}
            >
              {measured ? (
                <View
                  testID={`zone2-week-${week.weekStart}`}
                  className="rounded"
                  style={{
                    height: `${week.inZonePercent}%`,
                    backgroundColor: HEART_RATE_ZONE_COLORS[1],
                  }}
                />
              ) : null}
              {week.inZonePercent === 0 ? (
                // Measured, with no time in Zone 2: a mark, not a share.
                <View className="h-0.5 rounded bg-text-secondary" />
              ) : null}
            </TouchableOpacity>
          );
        })}
      </View>
      <View className="flex-row justify-between mt-1">
        {[trend.weeks[0], trend.weeks.at(-1)].map((week) =>
          week ? (
            <Text key={week.weekStart} className="text-text-secondary text-xs">
              {dayLabel(week.weekStart)}
            </Text>
          ) : null
        )}
      </View>
      <Text className="text-text-secondary text-xs mt-3">
        {t('exerciseStatistics.cardio.zone2Trend.note', {
          defaultValue:
            'Running laps only, against your current Zone 2 ({{lower}} to {{upper}} bpm). Runs without labelled laps are left out.',
          lower: trend.range.lowerBpm,
          upper: trend.range.upperBpm,
        })}
      </Text>
    </View>
  );
};

export default Zone2TrendCard;
