import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import Icon from '../Icon';

/** Shown for logged blood, or black or red stool. Information, not a diagnosis. */
export const BowelWarning: React.FC = () => {
  const { t } = useTranslation();
  const [textSecondary] = useCSSVariable(['--color-text-secondary']) as [
    string,
  ];
  return (
    <View className="flex-row gap-2 rounded-xl border border-border-subtle bg-raised p-3">
      <Icon name="info-circle" size={18} color={textSecondary} />
      <Text className="flex-1 text-sm text-text-secondary">
        {t('bowel.warning', {
          defaultValue:
            'Blood, or black or red stool, is worth telling a doctor about. Get urgent help if the bleeding is heavy or does not stop.',
        })}
      </Text>
    </View>
  );
};
