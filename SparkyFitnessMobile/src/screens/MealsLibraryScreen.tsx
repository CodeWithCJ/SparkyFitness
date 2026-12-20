import { useTranslation } from 'react-i18next';
import React, { useCallback } from 'react';
import { View } from 'react-native';
import RecipeLibraryBody from '../components/recipes/RecipeLibraryBody';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { ownershipFilterHeaderMenu } from '../utils/shareStatus';
import type { RootStackScreenProps } from '../types/navigation';
import type { Meal } from '../types/meals';

type MealsLibraryScreenProps = RootStackScreenProps<'MealsLibrary'>;

const MealsLibraryScreen: React.FC<MealsLibraryScreenProps> = ({
  navigation,
}) => {
  const { t } = useTranslation();
  const ownershipFilter = useAppPreferencesStore(
    (s) => s.mealsLibraryOwnershipFilter
  );
  const setOwnershipFilter = useAppPreferencesStore(
    (s) => s.setMealsLibraryOwnershipFilter
  );

  const handleMealPress = useCallback(
    (meal: Meal) => {
      navigation.navigate('MealDetail', { mealId: meal.id, initialMeal: meal });
    },
    [navigation]
  );

  const header = useScreenHeader({
    title: t('mealLibrary.title', { defaultValue: 'Meals' }),
    left: { kind: 'back' },
    right: ownershipFilterHeaderMenu({
      noun: t('mealLibrary.noun', { defaultValue: 'meals' }),
      labels: {
        all: t('ownership.all', { defaultValue: 'All' }),
        mine: t('ownership.mine', { defaultValue: 'Mine' }),
        family: t('ownership.family', { defaultValue: 'Family' }),
        public: t('ownership.public', { defaultValue: 'Public' }),
      },
      showLabel: t('ownership.show', { defaultValue: 'Show' }),
      filterAccessibilityLabel: t('ownership.filter', {
        defaultValue: 'Filter {{noun}}, filtered to {{filter}}',
      }),
      identifier: 'meals-library-filter',
      filter: ownershipFilter,
      onSelect: setOwnershipFilter,
    }),
  });

  return (
    <View className="flex-1 bg-background">
      {header}
      <RecipeLibraryBody
        ownershipFilter={ownershipFilter}
        onResetOwnershipFilter={() => setOwnershipFilter('all')}
        onOpenMeal={handleMealPress}
        onImportMealie={() => navigation.navigate('RecipeImport')}
        onImportSource={() => navigation.navigate('RecipeSourceImport')}
      />
      {isConnected ? (
        <Button
          variant="secondary"
          className="mx-4 my-2"
          onPress={() => navigation.navigate('RecipeImport')}
        >
          {t('recipeImport.title', {
            defaultValue: 'Import recipe ingredients',
          })}
        </Button>
      ) : null}
      {canRead ? renderSearchBar() : null}
      <ServerGate offlineCapable>{renderContent()}</ServerGate>
    </View>
  );
};

export default MealsLibraryScreen;
