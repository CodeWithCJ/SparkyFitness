import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Icon from '../Icon';

export default function DashboardNutrientsFrame({
  children,
  onPressDetails,
}: {
  children: ReactNode;
  onPressDetails?: () => void;
}) {
  const { t } = useTranslation();
  const accent = useCSSVariable('--color-accent-primary') as string;
  return (
    <View className="bg-surface rounded-xl p-3 mb-3 shadow-sm">
      <Pressable
        onPress={onPressDetails}
        className="flex-row justify-between items-center mb-2 px-1"
      >
        <Text className="text-md font-bold text-text-secondary">
          {t('dashboard.nutrients', { defaultValue: 'Nutrients' })}
        </Text>
        <View className="flex-row items-center">
          <Text className="text-xs font-semibold text-accent-primary mr-1">
            {t('common.details', { defaultValue: 'Details' })}
          </Text>
          <Icon name="chevron-forward" size={14} color={accent} />
        </View>
      </Pressable>
      <View className="flex-row flex-wrap justify-between">{children}</View>
    </View>
  );
}
