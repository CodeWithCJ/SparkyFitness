import { useCallback, useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import {
  filterRecipeLibrary,
  recipeTagChips,
  type RecipeLibraryFilter,
} from '@workspace/shared';
import { useMobileFeatures } from '../../hooks/useMobileFeatures';
import Button from '../ui/Button';
import Icon from '../Icon';
import RouteChip from '../RouteChip';
import StatusView from '../StatusView';
import OfflineBanner from '../OfflineBanner';
import ServerGate, { ServerStatusView } from '../ServerGate';
import LibrarySearchBar from '../LibrarySearchBar';
import { useActiveWorkoutBarPadding } from '../ActiveWorkoutBar';
import {
  useHideTabBarOnScroll,
  useShowTabBarOnChange,
} from '../../hooks/useHideTabBarOnScroll';
import RecipeLibraryCard from './RecipeLibraryCard';
import {
  useFavorites,
  useMealSearch,
  useMeals,
  useServerConnection,
  useProfile,
} from '../../hooks';
import { mealToPerServingNutrition } from '../../types/foodInfo';
import {
  filterByOwnership,
  ownershipFilterEmptyState,
  type OwnershipFilter,
} from '../../utils/shareStatus';
import type { Meal } from '../../types/meals';

interface RecipeLibraryBodyProps {
  ownershipFilter: OwnershipFilter;
  onResetOwnershipFilter: () => void;
  onOpenMeal: (meal: Meal) => void;
  onImportMealie: () => void;
  /** Read a recipe from a web link, pasted text or a photo. */
  onImportSource: () => void;
  /** Shown above the search bar (the tab's title and actions). */
  listHeader?: ReactElement | null;
  /**
   * The page runs under a native bar (native tabs). Everything then scrolls in
   * one list, because the system only insets a scroll view: anything placed
   * above it lands under the bar, which takes its taps.
   */
  automaticInsets?: boolean;
  /** Room the tab bar or the workout bar takes below the list. */
  activeWorkoutBarContext?: 'stack' | 'tabs';
}

function filterKey(filter: RecipeLibraryFilter): string {
  return filter.kind === 'tag' ? `tag:${filter.tag}` : filter.kind;
}

/**
 * The recipe library below a screen's header: the import card, search, quick
 * filters and one card per saved meal. Used by the Meals screen and by the
 * Recipes tab, which takes the Library tab's place when switched on.
 */
export default function RecipeLibraryBody({
  ownershipFilter,
  onResetOwnershipFilter,
  onOpenMeal,
  onImportMealie,
  onImportSource,
  listHeader,
  automaticInsets = false,
  activeWorkoutBarContext = 'stack',
}: RecipeLibraryBodyProps) {
  const { t } = useTranslation();
  const showRecipeBook = useMobileFeatures().isEnabled('recipeBook');
  const insets = useSafeAreaInsets();
  const onTabBarScroll = useHideTabBarOnScroll();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding(
    activeWorkoutBarContext
  );
  const [accentColor] = useCSSVariable(['--color-accent-primary']) as [string];
  const [searchText, setSearchText] = useState('');
  const [filter, setFilter] = useState<RecipeLibraryFilter>({ kind: 'all' });
  const [refreshing, setRefreshing] = useState(false);

  const { isConnected, status } = useServerConnection();
  // The meals kept on the phone are read while the server is away.
  const canRead = isConnected || status === 'unreachable';
  const { profile } = useProfile();
  const {
    meals,
    isLoading: isMealsLoading,
    isError: isMealsError,
    refetch: refetchMeals,
  } = useMeals({ enabled: canRead });
  const {
    searchResults,
    isSearching,
    isSearchActive,
    isSearchError,
    refetch: refetchSearch,
  } = useMealSearch(searchText, { enabled: canRead });
  const { favoriteMeals } = useFavorites({ enabled: isConnected });
  const favoriteMealIds = useMemo(
    () => new Set(favoriteMeals.map((m) => m.id)),
    [favoriteMeals]
  );

  const displayedMeals = isSearchActive ? searchResults : meals;
  const ownedMeals = useMemo(
    () => filterByOwnership(displayedMeals, ownershipFilter, profile?.id),
    [displayedMeals, ownershipFilter, profile?.id]
  );
  const tagChips = useMemo(() => recipeTagChips(meals), [meals]);
  const filteredMeals = useMemo(
    () =>
      showRecipeBook
        ? filterRecipeLibrary(ownedMeals, filter, mealToPerServingNutrition)
        : ownedMeals,
    [ownedMeals, filter, showRecipeBook]
  );
  const isLoading = isSearchActive
    ? isSearching && searchResults.length === 0
    : isMealsLoading;
  const isError = isSearchActive ? isSearchError : isMealsError;
  useShowTabBarOnChange(
    `${isLoading}|${isError}|${searchText}|${ownershipFilter}|${filterKey(filter)}`
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    if (isSearchActive) {
      await refetchSearch();
    } else {
      await refetchMeals();
    }
    setRefreshing(false);
  }, [isSearchActive, refetchMeals, refetchSearch]);

  const chips: { filter: RecipeLibraryFilter; label: string }[] = [
    {
      filter: { kind: 'all' },
      label: t('recipes.library.filterAll', { defaultValue: 'All' }),
    },
    {
      filter: { kind: 'quick' },
      label: t('recipes.library.filterQuick', {
        defaultValue: 'Quick (20 min or less)',
      }),
    },
    {
      filter: { kind: 'highProtein' },
      label: t('recipes.library.filterHighProtein', {
        defaultValue: 'High protein',
      }),
    },
    ...tagChips.map((tag) => ({
      filter: { kind: 'tag', tag } as RecipeLibraryFilter,
      label: tag,
    })),
  ];
  const selectedKey = filterKey(filter);

  // The standalone Mealie ingredient importer also works with ordinary meals.
  const importCard = !isConnected ? null : !showRecipeBook ? (
    <Button variant="secondary" className="mx-4 my-2" onPress={onImportMealie}>
      {t('recipes.library.importMealie', {
        defaultValue: 'Import Mealie ingredients',
      })}
    </Button>
  ) : (
    <View className="mx-4 mb-3 gap-2 rounded-xl bg-surface p-4 shadow-sm">
      <View className="flex-row items-center gap-2">
        <Icon name="sparkles" size={18} color={accentColor} />
        <Text className="text-base font-semibold text-text-primary">
          {t('recipes.library.importTitle', {
            defaultValue: 'Import a recipe',
          })}
        </Text>
      </View>
      <Text className="text-sm text-text-secondary">
        {t('recipes.library.importBodySources', {
          defaultValue:
            'Paste a recipe link, text or a photo, or bring one in from your Mealie server, and match its ingredients to your foods.',
        })}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        <Button variant="primary" onPress={onImportSource}>
          {t('recipes.library.importSource', {
            defaultValue: 'Link, text or photo',
          })}
        </Button>
        <Button variant="secondary" onPress={onImportMealie}>
          {t('recipes.library.importMealie', {
            defaultValue: 'Import Mealie ingredients',
          })}
        </Button>
      </View>
    </View>
  );

  const header = (
    <View>
      {importCard}
      {showRecipeBook && meals.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
          className="mb-3 grow-0"
        >
          {chips.map((chip) => {
            const key = filterKey(chip.filter);
            return (
              <RouteChip
                key={key}
                label={chip.label}
                selected={key === selectedKey}
                onPress={() => setFilter(chip.filter)}
              />
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  );

  const renderEmpty = () => {
    if (showRecipeBook && filter.kind !== 'all' && ownedMeals.length > 0) {
      return (
        <StatusView
          inline
          title={t('recipes.library.noFilterMatch', {
            defaultValue: 'No recipes match this filter',
          })}
          action={{
            label: t('recipes.library.showAll', { defaultValue: 'Show all' }),
            onPress: () => setFilter({ kind: 'all' }),
            variant: 'secondary',
          }}
        />
      );
    }
    if (
      ownershipFilter !== 'all' &&
      displayedMeals.length > 0 &&
      ownedMeals.length === 0
    ) {
      return (
        <StatusView
          inline
          {...ownershipFilterEmptyState({
            noun: t('mealLibrary.noun', { defaultValue: 'meals' }),
            filter: ownershipFilter,
            onReset: onResetOwnershipFilter,
            labels: {
              all: t('ownership.all', { defaultValue: 'All' }),
              mine: t('ownership.mine', { defaultValue: 'Mine' }),
              family: t('ownership.family', { defaultValue: 'Family' }),
              public: t('ownership.public', { defaultValue: 'Public' }),
            },
            emptyTitle: t('ownership.emptyTitle', {
              defaultValue: 'No {{noun}} in {{filter}}',
            }),
            emptySubtitle: t('ownership.emptySubtitle', {
              defaultValue: 'Change the filter to see your other {{noun}}.',
            }),
            showAllLabel: t('ownership.showAll', { defaultValue: 'Show All' }),
          })}
        />
      );
    }
    return (
      <StatusView
        inline
        title={
          isSearchActive
            ? t('mealLibrary.noMatch', {
                defaultValue: 'No matching meals found',
              })
            : t('mealLibrary.noItems', { defaultValue: 'No meals found' })
        }
        subtitle={
          isSearchActive
            ? t('mealLibrary.trySearch', {
                defaultValue:
                  'Try a different search term to find saved meals.',
              })
            : t('mealLibrary.empty', {
                defaultValue: 'Meals you create will appear here.',
              })
        }
      />
    );
  };

  // Shown in place of the meals while they load or when they fail to.
  const renderStatus = () => {
    if (isLoading) {
      return (
        <StatusView
          loading
          inline={automaticInsets}
          title={t('mealLibrary.loading', { defaultValue: 'Loading meals...' })}
        />
      );
    }

    if (isError) {
      return (
        <StatusView
          inline={automaticInsets}
          icon="alert-circle"
          iconTone="danger"
          iconSize={64}
          title={
            isSearchActive
              ? t('mealLibrary.searchFailed', {
                  defaultValue: 'Failed to search meals',
                })
              : t('mealLibrary.failed', {
                  defaultValue: 'Failed to load meals',
                })
          }
          subtitle={t('mealLibrary.check', {
            defaultValue: 'Please check your connection and try again.',
          })}
          action={{
            label: t('mealLibrary.retry', { defaultValue: 'Retry' }),
            onPress: () =>
              void (isSearchActive ? refetchSearch() : refetchMeals()),
            variant: 'primary',
          }}
        />
      );
    }

    return null;
  };

  const searchBar = canRead ? (
    <LibrarySearchBar
      value={searchText}
      onChangeText={setSearchText}
      placeholder={t('mealLibrary.search', {
        defaultValue: 'Search meals...',
      })}
      isSearching={isSearching}
    />
  ) : null;

  const renderList = ({
    data,
    listHeaderElement,
    empty,
  }: {
    data: Meal[];
    listHeaderElement: ReactElement;
    empty: ReactElement;
  }) => (
    <FlatList
      onScroll={activeWorkoutBarContext === 'tabs' ? onTabBarScroll : undefined}
      scrollEventThrottle={16}
      data={data}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => (
        <RecipeLibraryCard
          showRecipeBook={showRecipeBook}
          meal={item}
          isFavorite={favoriteMealIds.has(item.id)}
          onPress={() => onOpenMeal(item)}
        />
      )}
      ListHeaderComponent={listHeaderElement}
      ListEmptyComponent={empty}
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior={automaticInsets ? 'automatic' : 'never'}
      automaticallyAdjustsScrollIndicatorInsets={automaticInsets}
      refreshControl={
        canRead ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={accentColor}
          />
        ) : undefined
      }
      contentContainerStyle={{
        paddingBottom: insets.bottom + activeWorkoutBarPadding + 16,
        flexGrow: 1,
      }}
    />
  );

  const statusView = canRead ? renderStatus() : <ServerStatusView inline />;

  if (automaticInsets) {
    return renderList({
      data: statusView ? [] : filteredMeals,
      listHeaderElement: (
        <>
          {listHeader}
          {searchBar}
          {canRead && !isConnected ? <OfflineBanner /> : null}
          {statusView ? importCard : header}
        </>
      ),
      empty: statusView ?? renderEmpty(),
    });
  }

  return (
    <>
      {listHeader}
      {searchBar}
      {isLoading || isError ? importCard : null}
      <ServerGate offlineCapable>
        {renderStatus() ??
          renderList({
            data: filteredMeals,
            listHeaderElement: header,
            empty: renderEmpty(),
          })}
      </ServerGate>
    </>
  );
}
