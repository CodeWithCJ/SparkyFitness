import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import Button from '../components/ui/Button';
import Icon from '../components/Icon';
import RecipeLibraryBody from '../components/recipes/RecipeLibraryBody';
import { useNavigationActionGuard } from '../hooks/useNavigationActionGuard';
import { useHideNativeHeaderOnScroll } from '../hooks/useHideNativeHeaderOnScroll';
import { useVerticalBar } from '../hooks/useVerticalBar';
import { useNativeIOSTabsActive } from '../services/nativeTabBarPreference';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { RootStackParamList } from '../types/navigation';
import type { Meal } from '../types/meals';

/**
 * The Recipes tab: shown in the Library tab's place while the `recipesTab`
 * feature is on. The rest of Library opens from its Library button.
 */
export default function RecipesTabScreen() {
  const { t } = useTranslation();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();
  const usesNativeTabs = useNativeIOSTabsActive();
  const verticalBar = useVerticalBar();
  const [accentColor] = useCSSVariable(['--color-accent-primary']) as [string];
  const { isNavigationLocked, runNavigationAction } =
    useNavigationActionGuard(navigation);
  const ownershipFilter = useAppPreferencesStore(
    (s) => s.mealsLibraryOwnershipFilter
  );
  useHideNativeHeaderOnScroll({
    active: usesNativeTabs && !verticalBar,
    enabled: true,
    view: ownershipFilter,
  });
  const setOwnershipFilter = useAppPreferencesStore(
    (s) => s.setMealsLibraryOwnershipFilter
  );

  const openMeal = useCallback(
    (meal: Meal) =>
      runNavigationAction(() =>
        navigation.navigate('MealDetail', {
          mealId: meal.id,
          initialMeal: meal,
        })
      ),
    [navigation, runNavigationAction]
  );

  const titleRow = (
    <View
      className="px-4 pb-3"
      style={usesNativeTabs ? undefined : { paddingTop: insets.top + 16 }}
    >
      {!usesNativeTabs ? (
        <Text className="mb-3 text-2xl font-bold text-text-primary">
          {t('recipes.tab.title', { defaultValue: 'Recipes' })}
        </Text>
      ) : null}
      <View className="flex-row gap-2">
        <Button
          variant="primary"
          className="flex-1 flex-row items-center justify-center gap-1.5"
          disabled={isNavigationLocked}
          onPress={() =>
            runNavigationAction(() => navigation.navigate('MealAdd'))
          }
        >
          <Icon name="add" size={16} color="#ffffff" />
          <Text className="text-base font-semibold text-white">
            {t('recipes.tab.newRecipe', { defaultValue: 'New recipe' })}
          </Text>
        </Button>
        <Button
          variant="secondary"
          className="flex-1 flex-row items-center justify-center gap-1.5"
          disabled={isNavigationLocked}
          onPress={() =>
            runNavigationAction(() => navigation.navigate('LibraryHub'))
          }
          accessibilityLabel={t('recipes.tab.openLibrary', {
            defaultValue: 'Open Library',
          })}
        >
          <Icon name="tab-library" size={16} color={accentColor} />
          <Text className="text-base font-semibold text-accent-primary">
            {t('navigation.library', { defaultValue: 'Library' })}
          </Text>
        </Button>
      </View>
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      <RecipeLibraryBody
        ownershipFilter={ownershipFilter}
        onResetOwnershipFilter={() => setOwnershipFilter('all')}
        onOpenMeal={openMeal}
        onImportMealie={() =>
          runNavigationAction(() => navigation.navigate('RecipeImport'))
        }
        onImportSource={() =>
          runNavigationAction(() => navigation.navigate('RecipeSourceImport'))
        }
        listHeader={titleRow}
        automaticInsets={usesNativeTabs}
        activeWorkoutBarContext="tabs"
      />
    </View>
  );
}
