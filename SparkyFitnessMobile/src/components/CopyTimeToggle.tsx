import { Switch, Text, View, Pressable } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { useCopyTime } from '../hooks/useCopyTime';

export default function CopyTimeToggle({
  visible,
  enabled,
  change,
  skipPrompt,
}: ReturnType<typeof useCopyTime>) {
  const { t } = useTranslation();
  if (!visible) return null;
  const label = t('copyFromYesterday.useCurrentTime', {
    defaultValue: 'Set eaten time to now',
  });
  return (
    <>
      <View className="flex-row items-center justify-between gap-2 py-1">
        <Text className="flex-1 text-text-primary">{label}</Text>
        <Switch
          accessibilityLabel={label}
          value={enabled}
          onValueChange={change}
        />
      </View>
      {skipPrompt && (
        <Pressable
          accessibilityRole="button"
          onPress={() => change(enabled, false)}
          className="py-2"
        >
          <Text className="text-accent-primary">
            {t('copyFromYesterday.askAgain', {
              defaultValue: 'Ask again when copying from yesterday',
            })}
          </Text>
        </Pressable>
      )}
    </>
  );
}
