import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import type { PowerCurveBest, PowerCurveResponse } from '@workspace/shared';
import PowerCurveChart from './PowerCurveChart';
import { formatLocalizedNumber, getAppLocale } from '../../localization';
import {
  POWER_CURVE_KEY_DURATIONS,
  powerDurationLabel,
} from '../../utils/powerCurveFormat';
import { formatShortDate } from '../../utils/dateUtils';

interface PowerCurveCardProps {
  data: PowerCurveResponse | undefined;
}

/**
 * Best average power for each length of effort over rides with a power
 * meter: the last 90 days against every ride, with the 5 s, 1 min, 5 min and
 * 20 min bests listed. Nothing is drawn until a ride with power is synced.
 */
const PowerCurveCard: React.FC<PowerCurveCardProps> = ({ data }) => {
  const { t } = useTranslation();
  const [recentColor, allTimeColor] = useCSSVariable([
    '--color-cat-amber',
    '--color-text-muted',
  ]) as [string, string];
  if (!data || data.totalRides === 0) return null;

  const watts = (best: PowerCurveBest | null | undefined) =>
    best
      ? t('powerCurve.watts', {
          defaultValue: '{{value}} W',
          value: formatLocalizedNumber(best.watts),
        })
      : '–';
  const recentLabel = t('powerCurve.recent', {
    defaultValue: 'Last {{days}} days',
    days: data.days,
  });
  const allTimeLabel = t('powerCurve.allTime', { defaultValue: 'All rides' });

  return (
    <View
      className="bg-surface rounded-xl p-4 mb-4 shadow-sm"
      testID="power-curve-card"
    >
      <Text className="text-text-primary text-base font-bold">
        {t('powerCurve.title', { defaultValue: 'Power Curve' })}
      </Text>
      <Text className="text-text-secondary text-xs mt-0.5 mb-3">
        {t('powerCurve.subtitle', {
          count: data.recentRides,
          defaultValue_one:
            'Your best average power for each length of effort, from rides with a power meter. {{count}} ride with power in the last {{days}} days.',
          defaultValue_other:
            'Your best average power for each length of effort, from rides with a power meter. {{count}} rides with power in the last {{days}} days.',
          defaultValue:
            'Your best average power for each length of effort, from rides with a power meter. {{count}} rides with power in the last {{days}} days.',
          days: data.days,
        })}
      </Text>
      <PowerCurveChart
        durations={data.durations}
        series={[
          {
            label: recentLabel,
            color: recentColor,
            values: data.recent.map((best) => best?.watts ?? null),
          },
          {
            label: allTimeLabel,
            color: allTimeColor,
            values: data.allTime.map((best) => best?.watts ?? null),
          },
        ]}
      />
      <View className="flex-row mt-3 mb-1">
        <Text className="text-text-muted text-xs flex-1" />
        <Text className="text-text-muted text-xs flex-1 text-right">
          {recentLabel}
        </Text>
        <Text className="text-text-muted text-xs flex-1 text-right">
          {allTimeLabel}
        </Text>
      </View>
      {POWER_CURVE_KEY_DURATIONS.map((seconds) => {
        const index = data.durations.indexOf(seconds);
        if (index < 0) return null;
        const recent = data.recent[index];
        const allTime = data.allTime[index];
        return (
          <View
            key={seconds}
            className="flex-row items-start py-1.5 border-t border-border-subtle"
            testID={`power-curve-row-${seconds}`}
          >
            <Text className="text-text-primary text-sm flex-1">
              {powerDurationLabel(t, seconds)}
            </Text>
            <View className="flex-1 items-end">
              <Text className="text-text-primary text-sm font-semibold">
                {watts(recent)}
              </Text>
              {recent ? (
                <Text className="text-text-muted text-xs">
                  {formatShortDate(recent.entryDate, getAppLocale())}
                </Text>
              ) : null}
            </View>
            <View className="flex-1 items-end">
              <Text className="text-text-secondary text-sm">
                {watts(allTime)}
              </Text>
              {allTime ? (
                <Text className="text-text-muted text-xs">
                  {formatShortDate(allTime.entryDate, getAppLocale())}
                </Text>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
};

export default PowerCurveCard;
