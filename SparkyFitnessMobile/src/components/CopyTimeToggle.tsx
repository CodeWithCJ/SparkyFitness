import { Switch, Text, View, Pressable } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { useCopyTime } from '../hooks/useCopyTime';

export default function CopyTimeToggle({
  visible,
  enabled,
  change,
  skipPrompt,
  shortcut,
}: ReturnType<typeof useCopyTime> & {
  shortcut?: ReturnType<typeof useCopyTime>;
}) {
  const { t } = useTranslation();
  const reset = shortcut ?? { enabled, skipPrompt, change };
  if (!visible) return null;
  const label = t('copyFromYesterday.useCurrentTime', {
    defaultValue: 'Set eaten time to the current time of day',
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
      {reset.skipPrompt && (
        <Pressable
          accessibilityRole="button"
          onPress={() => reset.change(reset.enabled, false)}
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
