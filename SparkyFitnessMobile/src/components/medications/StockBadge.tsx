import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { StockLevel } from '@workspace/shared';

/** "Low stock" / "Out of stock"; nothing while there is enough. */
const StockBadge: React.FC<{ level: StockLevel }> = ({ level }) => {
  const { t } = useTranslation();
  if (level === 'ok') return null;
  return (
    <View className="rounded-full border border-border px-1.5 py-0.5">
      <Text className="text-[10px] text-text-primary">
        {level === 'out'
          ? t('medications.stock.out', { defaultValue: 'Out of stock' })
          : t('medications.stock.low', { defaultValue: 'Low stock' })}
      </Text>
    </View>
  );
};

export default StockBadge;
