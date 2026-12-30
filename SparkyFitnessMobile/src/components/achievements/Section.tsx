import React from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import Button from '../ui/Button';

/** A heading over a white card with a line between its rows. */
export const Section: React.FC<{
  title: string;
  hint?: string;
  children: React.ReactNode;
}> = ({ title, hint, children }) => (
  <View className="mb-5">
    <Text
      className="text-lg font-semibold text-text-primary"
      accessibilityRole="header"
    >
      {title}
    </Text>
    {hint ? <Text className="text-sm text-text-secondary">{hint}</Text> : null}
    <View className="mt-2">{children}</View>
  </View>
);

export const Rows: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <View className="rounded-xl bg-surface px-4 shadow-sm">
    {React.Children.toArray(children).map((child, i) => (
      <View key={i} className={i > 0 ? 'border-t border-border-subtle' : ''}>
        {child}
      </View>
    ))}
  </View>
);

export const Note: React.FC<{ children: string }> = ({ children }) => (
  <Text className="py-4 text-sm text-text-secondary">{children}</Text>
);

export const LoadFailed: React.FC<{ onRetry: () => void }> = ({ onRetry }) => {
  const { t } = useTranslation();
  return (
    <View className="items-center gap-3 py-8">
      <Text className="text-base text-text-secondary">
        {t('achievements.loadFailed', {
          defaultValue: 'Could not load this.',
        })}
      </Text>
      <Button variant="secondary" onPress={onRetry}>
        {t('common.retry', { defaultValue: 'Retry' })}
      </Button>
    </View>
  );
};
