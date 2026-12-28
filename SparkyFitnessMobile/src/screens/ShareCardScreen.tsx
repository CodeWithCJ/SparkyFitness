import React from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ShareCardFor } from '../components/share/cards';
import { useScreenHeader } from '../hooks/useScreenHeader';
import type { RootStackScreenProps } from '../types/navigation';

const ShareCardScreen: React.FC<RootStackScreenProps<'ShareCard'>> = ({
  route,
}) => {
  const { t } = useTranslation();
  const title = t('share.title', { defaultValue: 'Share' });
  const header = useScreenHeader({
    title,
    nativeTitle: title,
    left: { kind: 'back' },
  });
  return (
    <View className="flex-1 bg-background">
      {header}
      <ShareCardFor request={route.params.request} />
    </View>
  );
};

export default ShareCardScreen;
