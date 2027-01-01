import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Icon from '../Icon';

type ChartTitleRowProps = {
  title: string;
  /** Opens the chart's own detailed report. Omitted hides the link entirely, for a
   * chart with no dedicated report to open. */
  onSeeMore?: () => void;
};

/**
 * The title row every Health Trends chart card shares, with an optional link into that
 * chart's own detailed report.
 */
const ChartTitleRow: React.FC<ChartTitleRowProps> = ({ title, onSeeMore }) => {
  const { t } = useTranslation();
  const accentColor = useCSSVariable('--color-accent-primary') as string;

  return (
    <View className="flex-row items-center justify-between mb-2">
      <Text className="text-text-primary text-lg font-semibold flex-1 mr-2">
        {title}
      </Text>
      {onSeeMore ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          onPress={onSeeMore}
          className="flex-row items-center"
        >
          <Text className="text-accent-primary text-sm font-medium">
            {t('charts.seeMore', { defaultValue: 'See More' })}
          </Text>
          <Icon
            name="chevron-forward"
            size={14}
            color={accentColor}
            style={{ marginLeft: 2 }}
          />
        </Pressable>
      ) : null}
    </View>
  );
};

export default ChartTitleRow;
