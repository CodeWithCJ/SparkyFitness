import { useState, type ReactNode } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Icon from '../Icon';

const MIN_TWO_COLUMN_WIDTH = 260;
// Estimate the content width until the grid reports its actual layout.
const HORIZONTAL_PADDING = 2 * (16 + 12);

export default function DashboardNutrientsFrame({
  children,
  onPressDetails,
}: {
  children: (widthClassName: 'w-full' | undefined) => ReactNode;
  onPressDetails?: () => void;
}) {
  const { t } = useTranslation();
  const { width, fontScale } = useWindowDimensions();
  const [gridWidth, setGridWidth] = useState(0);
  const stackNutrients =
    (gridWidth || width - HORIZONTAL_PADDING) / fontScale <
    MIN_TWO_COLUMN_WIDTH;
  const accent = useCSSVariable('--color-accent-primary') as string;
  return (
    <View className="bg-surface rounded-xl p-3 mb-3 shadow-sm">
      <Pressable
        onPress={onPressDetails}
        className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-2 px-1"
      >
        <Text className="max-w-full text-md font-bold text-text-secondary">
          {t('dashboard.nutrients', { defaultValue: 'Nutrients' })}
        </Text>
        <View className="max-w-full flex-row items-center">
          <Text className="shrink text-xs font-semibold text-accent-primary mr-1">
            {t('common.details', { defaultValue: 'Details' })}
          </Text>
          <Icon name="chevron-forward" size={14} color={accent} />
        </View>
      </Pressable>
      <View
        testID="dashboard-nutrients-grid"
        className="flex-row flex-wrap justify-between"
        onLayout={({ nativeEvent }) => setGridWidth(nativeEvent.layout.width)}
      >
        {children(stackNutrients ? 'w-full' : undefined)}
      </View>
    </View>
  );
}
