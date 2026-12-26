import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Svg, { Polyline, Rect, Text as SvgText } from 'react-native-svg';
import { useCSSVariable } from 'uniwind';
import {
  DEFAULT_DEMO_PRESENTATION,
  type DashboardPresentation,
} from '../../constants/dashboardCards';
import { formatLocalizedNumber } from '../../localization';

const samples = [32, 54, 43, 76, 67, 87];

export default function DashboardDemoCard({
  settings = DEFAULT_DEMO_PRESENTATION,
}: {
  settings?: DashboardPresentation;
}) {
  const { t } = useTranslation();
  const [ink, accent] = useCSSVariable([
    '--color-text-primary',
    '--color-accent-primary',
  ]) as [string, string];
  return (
    <View className="flex-1 rounded-xl bg-surface px-2 py-1 overflow-hidden">
      <Text
        className="text-sm font-semibold text-text-primary"
        numberOfLines={1}
      >
        {t('dashboardPages.demo', { defaultValue: 'Sample chart' })}
      </Text>
      <View className="flex-1">
        <Svg
          width="100%"
          height="100%"
          viewBox="0 0 180 104"
          preserveAspectRatio="none"
        >
          {settings.display === 'line' && (
            <Polyline
              points={samples
                .map((value, i) => `${15 + 30 * i},${92 - value * 0.8}`)
                .join(' ')}
              stroke={accent}
              strokeWidth={3}
              fill="none"
            />
          )}
          {samples.map((value, i) => {
            const x = 15 + i * 30;
            const y = 92 - value * 0.8;
            return (
              <React.Fragment key={i}>
                {settings.display === 'bars' && (
                  <Rect
                    x={x - 8}
                    y={y}
                    width={16}
                    height={92 - y}
                    rx={3}
                    fill={accent}
                  />
                )}
                {settings.values && (
                  <SvgText
                    x={x}
                    y={y - 4}
                    fontSize={10}
                    fill={ink}
                    textAnchor="middle"
                  >
                    {formatLocalizedNumber(value)}
                  </SvgText>
                )}
                {settings.labels && (
                  <SvgText
                    x={x}
                    y={103}
                    fontSize={10}
                    fill={ink}
                    textAnchor="middle"
                  >
                    {formatLocalizedNumber(i + 1)}
                  </SvgText>
                )}
              </React.Fragment>
            );
          })}
        </Svg>
      </View>
    </View>
  );
}
