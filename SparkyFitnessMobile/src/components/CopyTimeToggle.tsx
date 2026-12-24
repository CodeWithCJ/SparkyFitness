import { Switch, Text, View, Pressable } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { useCopyTime } from '../hooks/useCopyTime';

export function CopyTimeError({ retry }: { retry: () => void }) {
  const { t } = useTranslation();
  return (
    <View className="flex-row items-center gap-2 py-1">
      <Text
        accessibilityRole="alert"
        className="flex-1 text-sm text-text-primary"
      >
        {t('copyFromYesterday.preferenceError', {
          defaultValue: 'Could not load your saved copy preference.',
        })}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={retry}
        className="min-h-11 justify-center px-2"
      >
        <Text className="font-semibold text-accent-primary">
          {t('common.retry', { defaultValue: 'Retry' })}
        </Text>
      </Pressable>
    </View>
  );
}

export default function CopyTimeToggle({
  retry,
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
  if (retry) return <CopyTimeError retry={retry} />;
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
