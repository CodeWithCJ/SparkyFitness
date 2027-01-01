import React, { useContext } from 'react';
import { Pressable, Text } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Icon from '../Icon';
import type { RootStackParamList } from '../../types/navigation';
import type { ShareRequest } from '../../types/share';

/** "Share" under a diary entry or a report: opens the share card screen. */
const ShareRow: React.FC<{ request: ShareRequest; label?: string }> = ({
  request,
  label,
}) => {
  const { t } = useTranslation();
  // Read from context, not useNavigation: screens that take navigation as a
  // prop can be drawn without a container, and the row must not break them.
  const navigation = useContext(NavigationContext) as
    NativeStackNavigationProp<RootStackParamList> | undefined;
  const [accent] = useCSSVariable(['--color-accent-primary']) as [string];
  const title = label ?? t('share.title', { defaultValue: 'Share' });
  return (
    <Pressable
      className="my-2 min-h-11 flex-row items-center justify-center gap-2 rounded-xl bg-surface"
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={() => navigation?.navigate('ShareCard', { request })}
    >
      <Icon name="share" size={18} color={accent} />
      <Text className="text-sm font-medium text-text-primary">{title}</Text>
    </Pressable>
  );
};

export default ShareRow;
