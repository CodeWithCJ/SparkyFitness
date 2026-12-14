import { Switch, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { useCopyTime } from '../hooks/useCopyTime';

export default function CopyTimeToggle({
  visible,
  enabled,
  change,
}: ReturnType<typeof useCopyTime>) {
  const { t } = useTranslation();
  if (!visible) return null;
  const label = t('copyFromYesterday.useCurrentTime', {
    defaultValue: 'Set eaten time to now',
  });
  return (
    <View className="flex-row items-center justify-between gap-2 py-1">
      <Text className="flex-1 text-text-primary">{label}</Text>
      <Switch
        accessibilityLabel={label}
        value={enabled}
        onValueChange={change}
      />
    </View>
  );
}
