import React from 'react';
import { Linking, Text, View } from 'react-native';
import { getFoodProviderMetadata } from '@workspace/shared';
import { addLog } from '../services/LogService';

interface FoodSourceCreditProps {
  providerType?: string | null;
  className?: string;
}

/**
 * The linked credit a food provider asks for wherever its nutrition data is
 * shown (#4628). Renders nothing for the other providers. In a list row it goes
 * beside the row's pressable, never inside it, so a tap or a screen reader
 * reaches the link without selecting the food.
 */
const FoodSourceCredit: React.FC<FoodSourceCreditProps> = ({
  providerType,
  className = '',
}) => {
  const credit = getFoodProviderMetadata(providerType)?.nutritionCredit;
  if (!credit) return null;
  return (
    <View className={`flex-row ${className}`}>
      <Text
        accessibilityRole="link"
        className="text-accent-primary text-xs underline"
        onPress={() => {
          Linking.openURL(credit.url).catch((error) => {
            addLog('Failed to open a link', 'WARNING', [
              credit.url,
              String(error),
            ]);
          });
        }}
      >
        {credit.text}
      </Text>
    </View>
  );
};

export default FoodSourceCredit;
