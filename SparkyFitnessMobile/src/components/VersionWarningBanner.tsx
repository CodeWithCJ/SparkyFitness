import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import type { useVersionWarning } from '../hooks/useVersionWarning';
import Icon from './Icon';

type Warning = NonNullable<ReturnType<typeof useVersionWarning>>;

export default function VersionWarningBanner({
  warning,
}: {
  warning: Warning;
}) {
  const { t } = useTranslation();
  const [secondary, onAccent] = useCSSVariable([
    '--color-text-secondary',
    '--color-on-accent',
  ]) as [string, string];

  const { appVersion, serverVersion, updateApp, dismiss } = warning;
  return (
    <View
      className={`mb-3 flex-row items-center rounded-2xl pl-4 py-3 ${
        updateApp
          ? 'border border-accent-primary bg-accent-primary/10'
          : 'bg-surface'
      }`}
    >
      {updateApp ? (
        <View className="h-8 w-8 items-center justify-center rounded-full bg-accent-fill">
          <Icon name="arrow-up" size={20} color={onAccent} />
        </View>
      ) : (
        <Icon name="info-circle" size={20} color={secondary} />
      )}
      <View className="flex-1 ml-3" accessibilityLiveRegion="polite">
        <Text className="font-semibold text-text-primary">
          {updateApp
            ? t('serverStatus.updateApp', {
                defaultValue: 'App update recommended',
              })
            : t('serverStatus.updateServer', {
                defaultValue: 'Server update recommended',
              })}
        </Text>
        <Text
          className={
            updateApp
              ? 'text-sm text-text-primary'
              : 'text-sm text-text-secondary'
          }
        >
          {t('serverStatus.versionMismatch', {
            defaultValue:
              'App {{appVersion}} and server {{serverVersion}} differ. Some features may not work as expected.',
            appVersion,
            serverVersion,
          })}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('common.dismiss', { defaultValue: 'Dismiss' })}
        onPress={dismiss}
        className="h-12 w-12 items-center justify-center"
      >
        <Icon name="close" size={18} color={secondary} />
      </Pressable>
    </View>
  );
}
