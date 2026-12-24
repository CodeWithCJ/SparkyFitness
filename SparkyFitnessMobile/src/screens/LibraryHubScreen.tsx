import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import LibraryScreen from './LibraryScreen';
import { useScreenHeader } from '../hooks/useScreenHeader';
import type { RootStackParamList } from '../types/navigation';

/**
 * Library as a pushed screen, opened from the Recipes tab that takes the
 * Library tab's place while the `recipesTab` feature is on.
 */
export default function LibraryHubScreen() {
  const { t } = useTranslation();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const header = useScreenHeader({
    title: t('navigation.library', { defaultValue: 'Library' }),
    left: { kind: 'back' },
  });
  return (
    <View className="flex-1 bg-background">
      {header}
      <LibraryScreen navigation={navigation} pushed />
    </View>
  );
}
