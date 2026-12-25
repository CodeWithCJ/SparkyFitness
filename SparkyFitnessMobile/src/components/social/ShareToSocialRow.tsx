import React from 'react';
import { Pressable, Text } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Icon from '../Icon';
import { useSocialStatus } from '../../hooks/useSocial';
import type { SocialShareSource } from '../../types/social';
import type { RootStackParamList } from '../../types/navigation';

/** "Share to Social" under a diary entry; absent while Social cannot be used. */
const ShareButton: React.FC<SocialShareSource> = ({ kind, id, label }) => {
  const { t } = useTranslation();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [accent] = useCSSVariable(['--color-accent-primary']) as [string];
  const title = t('social.share', { defaultValue: 'Share to Social' });
  return (
    <Pressable
      className="my-2 min-h-11 flex-row items-center justify-center gap-2 rounded-xl bg-surface"
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={() =>
        navigation.navigate('SocialComposer', { share: { kind, id, label } })
      }
    >
      <Icon name="share" size={18} color={accent} />
      <Text className="text-sm font-medium text-text-primary">{title}</Text>
    </Pressable>
  );
};

const ShareToSocialRow: React.FC<SocialShareSource> = (props) => {
  const { isAvailable, status } = useSocialStatus();
  // Posting needs a profile; someone who has not joined does that on the tab.
  return isAvailable && status?.profile ? <ShareButton {...props} /> : null;
};

export default ShareToSocialRow;
