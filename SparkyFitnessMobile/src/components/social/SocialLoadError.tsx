import React from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Button from '../ui/Button';

/** A failed read, said as such (never as "nothing there"), with a retry. */
const SocialLoadError: React.FC<{ onRetry: () => void }> = ({ onRetry }) => {
  const { t } = useTranslation();
  return (
    <View className="items-center gap-3 py-6">
      <Text className="text-center text-sm text-text-muted">
        {t('social.loadFailed', { defaultValue: 'Could not load this.' })}
      </Text>
      <Button variant="secondary" onPress={onRetry}>
        {t('social.retry', { defaultValue: 'Try again' })}
      </Button>
    </View>
  );
};

export default SocialLoadError;
