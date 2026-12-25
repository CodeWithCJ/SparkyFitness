import { View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import FeatureOffView from '../FeatureOffView';
import { useScreenHeader } from '../../hooks/useScreenHeader';
import { useSetMobileFeatureChoice } from '../../hooks/useFeatureChoices';
import type { RootStackParamList } from '../../types/navigation';

/** A restored recipe route must not start a timer or import while off. */
export default function RecipeBookOffView({
  modal = false,
  paused = false,
  onDiscardChanges,
}: {
  modal?: boolean;
  paused?: boolean;
  onDiscardChanges?: () => void;
}) {
  const { t } = useTranslation();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const choice = useSetMobileFeatureChoice();
  const name = t('featureSettings.recipeBook.title', {
    defaultValue: 'Recipe book',
  });
  const header = useScreenHeader({
    title: name,
    // A native iOS modal has no previous screen in its own navigation stack.
    left: modal
      ? { kind: 'dismiss', onPress: () => navigation.goBack() }
      : { kind: 'back' },
  });
  return (
    <View className="flex-1 bg-background">
      {header}
      <FeatureOffView
        title={t('featureSettings.off.title', {
          defaultValue: '{{name}} is turned off',
          name,
        })}
        description={
          paused
            ? t('featureSettings.recipeBook.paused', {
                defaultValue:
                  'Turn Recipe book back on to continue your draft. Closing this screen discards it.',
              })
            : undefined
        }
        turnOnDisabled={choice.state !== 'ready' || choice.isPending}
        onTurnOn={() => choice.setFeatureOn('recipeBook', true)}
        openFeaturesLabel={
          onDiscardChanges
            ? t('featureSettings.recipeBook.discardChanges', {
                defaultValue: 'Discard recipe changes',
              })
            : undefined
        }
        onOpenFeatures={
          onDiscardChanges ?? (() => navigation.navigate('FeatureSettings'))
        }
      />
    </View>
  );
}
