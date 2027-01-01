import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  View,
  Text,
  ScrollView,
  ActivityIndicator,
  Pressable,
  RefreshControl,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { useCSSVariable } from 'uniwind';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  useHideTabBarOnScroll,
  useShowTabBarOnChange,
} from '../hooks/useHideTabBarOnScroll';
import { useHideNativeHeaderOnScroll } from '../hooks/useHideNativeHeaderOnScroll';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import {
  useNativeIOSHeadersActive,
  useNativeIOSTabsActive,
} from '../services/nativeTabBarPreference';
import { useVerticalBar } from '../hooks/useVerticalBar';
import { useNavigationActionGuard } from '../hooks/useNavigationActionGuard';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { useAchievementsStatus } from '../hooks/useAchievements';
import { useSocialStatus } from '../hooks/useSocial';
import Button from '../components/ui/Button';
import CreateTile from '../components/CreateTile';
import FoodLibraryRow from '../components/FoodLibraryRow';
import LibraryBrowseGroup from '../components/LibraryBrowseGroup';
import { programTitle } from '../components/recording/RunProgramCard';
import { useRunProgram } from '../services/runProgramService';
import MealLibraryRow from '../components/MealLibraryRow';
import StatusView from '../components/StatusView';
import { ServerStatusView } from '../components/ServerGate';
import OfflineLibrary from '../components/OfflineLibrary';
import {
  useFavorites,
  useFoods,
  useMeals,
  useMedications,
  useWaterContainersQuery,
  useRecentMeals,
  useServerConnection,
  useSuggestedExercises,
} from '../hooks';
import { fetchExercisesCount } from '../services/api/exerciseApi';
import { fetchFoodsPage } from '../services/api/foodsApi';
import { fetchWorkoutPresetsPage } from '../services/api/workoutPresetsApi';
import type { Exercise } from '../types/exercise';
import { foodItemToFoodInfo } from '../types/foodInfo';
import type { FoodItem } from '../types/foods';
import type { Meal } from '../types/meals';
import type { RootStackParamList } from '../types/navigation';

type LibraryScreenProps = {
  navigation: NativeStackNavigationProp<RootStackParamList>;
  /** Opened as a pushed screen (from the Recipes tab, which takes this tab's
   * place) rather than as the tab itself: no status-bar room or big title,
   * since the pushed screen has its own header. */
  pushed?: boolean;
};

const RECENT_LIMIT = 4;

type RecentItem =
  | { type: 'meal'; data: Meal }
  | { type: 'food'; data: FoodItem }
  | { type: 'exercise'; data: Exercise };

const LibraryScreen: React.FC<LibraryScreenProps> = ({
  navigation,
  pushed = false,
}) => {
  const { t } = useTranslation();
  const { status: storedProgram, enabled: programEnabled } = useRunProgram();
  const activeProgram = programEnabled ? storedProgram : null;
  const { isEnabled: isFeatureOn } = useMobileFeatures();
  const social = useSocialStatus();
  const refetchSocial = social.refetch;
  const achievements = useAchievementsStatus();
  const refetchAchievements = achievements.refetch;
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding();
  const onTabBarScroll = useHideTabBarOnScroll();
  const usesNativeTabs = useNativeIOSTabsActive();
  const usesNativeHeader = useNativeIOSHeadersActive();
  // Only the tab itself pads for the status bar; a pushed screen's header has.
  const ownsTopInset = !pushed && !usesNativeTabs;
  // The system adjusts the scroll insets under a native bar.
  const nativeChrome = pushed ? usesNativeHeader : usesNativeTabs;
  const verticalBar = useVerticalBar();
  const { width, fontScale } = useWindowDimensions();
  const [gridWidth, setGridWidth] = useState(0);
  // Allow for the screen gutters until the measured grid width is available.
  const tileClass =
    (gridWidth || width - 32) / fontScale < 250
      ? 'w-full mb-3'
      : 'w-[48%] mb-3';
  const accentColor = useCSSVariable('--color-accent-primary') as string;
  const [isRefreshing, setIsRefreshing] = useState(false);
  const { isNavigationLocked, runNavigationAction } =
    useNavigationActionGuard(navigation);
  const {
    isConnected,
    isLoading: isConnectionLoading,
    status: connectionStatus,
  } = useServerConnection();
  const { favoriteFoods, favoriteMeals } = useFavorites({
    enabled: isConnected,
  });
  const favoriteFoodIds = useMemo(
    () => new Set(favoriteFoods.map((f) => f.id)),
    [favoriteFoods]
  );
  const favoriteMealIds = useMemo(
    () => new Set(favoriteMeals.map((m) => m.id)),
    [favoriteMeals]
  );
  const {
    recentFoods,
    isLoading: isFoodsLoading,
    isError: isFoodsError,
    refetch: refetchFoods,
  } = useFoods({ enabled: isConnected });
  const {
    recentMeals,
    isLoading: isRecentMealsLoading,
    isError: isRecentMealsError,
    refetch: refetchRecentMeals,
  } = useRecentMeals({ enabled: isConnected, limit: RECENT_LIMIT });
  const { meals, refetch: refetchMeals } = useMeals({ enabled: isConnected });
  const medicationsOn = isFeatureOn('medications');
  const { data: medications, refetch: refetchMedications } = useMedications({
    enabled: isConnected && medicationsOn,
  });
  const { containers: waterContainers } = useWaterContainersQuery({
    enabled: isConnected,
  });
  const {
    recentExercises,
    isLoading: isRecentExercisesLoading,
    isError: isRecentExercisesError,
    refetch: refetchRecentExercises,
  } = useSuggestedExercises();
  // Foods count uses the ['foods', ...] prefix so it is invalidated by the
  // existing `foodsQueryKey` invalidations in useSaveFood / useDeleteFood.
  const { data: foodsCount, refetch: refetchFoodsCount } = useQuery({
    queryKey: ['foods', 'count'] as const,
    queryFn: () =>
      fetchFoodsPage({ page: 1, itemsPerPage: 1 }).then(
        (r) => r.pagination.totalCount
      ),
    enabled: isConnected,
    staleTime: 1000 * 60 * 5,
  });
  const { data: exercisesCount, refetch: refetchExercisesCount } = useQuery({
    queryKey: ['exercises', 'count'] as const,
    queryFn: fetchExercisesCount,
    enabled: isConnected,
    staleTime: 1000 * 60 * 5,
  });
  const { data: presetsCount, refetch: refetchPresetsCount } = useQuery({
    queryKey: ['workoutPresets', 'count'] as const,
    queryFn: () =>
      fetchWorkoutPresetsPage({ page: 1, pageSize: 1 }).then(
        (r) => r.pagination.totalCount
      ),
    enabled: isConnected,
    staleTime: 1000 * 60 * 5,
  });

  const onRefresh = useCallback(async () => {
    if (!isConnected) return;
    setIsRefreshing(true);
    try {
      await Promise.all([
        refetchFoods(),
        refetchRecentMeals(),
        refetchMeals(),
        refetchFoodsCount(),
        refetchExercisesCount(),
        refetchPresetsCount(),
        refetchRecentExercises(),
        refetchSocial(),
        refetchAchievements(),
        ...(medicationsOn ? [refetchMedications()] : []),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  }, [
    isConnected,
    refetchFoods,
    refetchRecentMeals,
    refetchMeals,
    refetchFoodsCount,
    refetchExercisesCount,
    refetchPresetsCount,
    refetchRecentExercises,
    refetchSocial,
    refetchAchievements,
    medicationsOn,
    refetchMedications,
  ]);

  const recentItems = useMemo<RecentItem[]>(() => {
    const items: RecentItem[] = [];
    let mi = 0;
    let fi = 0;
    let ei = 0;
    while (items.length < RECENT_LIMIT) {
      const hasMeal = mi < recentMeals.length;
      const hasFood = fi < recentFoods.length;
      const hasExercise = ei < recentExercises.length;
      if (!hasMeal && !hasFood && !hasExercise) break;
      if (hasMeal) {
        items.push({ type: 'meal', data: recentMeals[mi++] });
        if (items.length >= RECENT_LIMIT) break;
      }
      if (hasFood) {
        items.push({ type: 'food', data: recentFoods[fi++] });
        if (items.length >= RECENT_LIMIT) break;
      }
      if (hasExercise)
        items.push({ type: 'exercise', data: recentExercises[ei++] });
    }
    return items;
  }, [recentMeals, recentFoods, recentExercises]);

  const isRecentLoading =
    isFoodsLoading || isRecentMealsLoading || isRecentExercisesLoading;
  const showRecentError =
    !isRecentLoading &&
    recentItems.length === 0 &&
    (isFoodsError || isRecentMealsError || isRecentExercisesError);

  const retryRecent = () => {
    void refetchFoods();
    void refetchRecentMeals();
    void refetchRecentExercises();
  };

  useShowTabBarOnChange(`${connectionStatus}|${isConnected}`);
  useHideNativeHeaderOnScroll({
    active: usesNativeTabs && !pushed && !verticalBar,
    enabled: true,
    view: `${connectionStatus}|${isConnected}`,
  });

  // A server that is set up but not answering: offer what the phone has saved.
  if (connectionStatus === 'unreachable') {
    return (
      <View
        className="flex-1 bg-background"
        style={ownsTopInset ? { paddingTop: insets.top } : undefined}
      >
        <OfflineLibrary
          pushed={pushed}
          onOpenWorkoutPresets={() =>
            runNavigationAction(() =>
              navigation.navigate('WorkoutPresetsLibrary')
            )
          }
          onOpenExercises={() =>
            runNavigationAction(() => navigation.navigate('ExercisesLibrary'))
          }
          onOpenFoods={() =>
            runNavigationAction(() => navigation.navigate('FoodsLibrary'))
          }
          onOpenTrainingCalendar={() =>
            runNavigationAction(() => navigation.navigate('TrainingCalendar'))
          }
          onOpenTrainingPrograms={() =>
            runNavigationAction(() => navigation.navigate('RunPrograms'))
          }
          onOpenMeals={() =>
            runNavigationAction(() => navigation.navigate('MealsLibrary'))
          }
          onOpenShoppingList={() =>
            runNavigationAction(() => navigation.navigate('ShoppingList'))
          }
        />
      </View>
    );
  }

  if (!isConnectionLoading && !isConnected) {
    return (
      <View
        className="flex-1 bg-background"
        style={ownsTopInset ? { paddingTop: insets.top } : undefined}
      >
        <ServerStatusView />
      </View>
    );
  }

  if (isConnectionLoading) {
    return (
      <View
        className="flex-1 bg-background"
        style={ownsTopInset ? { paddingTop: insets.top } : undefined}
      >
        <StatusView
          loading
          title={t('screens.library.loading', {
            defaultValue: 'Loading library...',
          })}
        />
      </View>
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-background"
      style={[
        { flex: 1 },
        ownsTopInset ? { paddingTop: insets.top } : undefined,
      ]}
      contentContainerStyle={{
        paddingHorizontal: 16,
        ...(!usesNativeTabs ? { paddingTop: 16 } : null),
        // Room under the large title beside a vertical bar.
        ...(usesNativeTabs && !pushed && verticalBar
          ? { paddingTop: 12 }
          : null),
        paddingBottom: insets.bottom + activeWorkoutBarPadding + 16,
      }}
      onScroll={pushed ? undefined : onTabBarScroll}
      scrollEventThrottle={16}
      contentInsetAdjustmentBehavior={nativeChrome ? 'automatic' : 'never'}
      automaticallyAdjustsScrollIndicatorInsets={nativeChrome}
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={onRefresh}
          tintColor={accentColor}
        />
      }
    >
      {!usesNativeTabs && !pushed && (
        <View className="mb-6">
          <Text className="text-2xl font-bold text-text-primary">
            {t('screens.library.title', { defaultValue: 'Library' })}
          </Text>
        </View>
      )}

      <View className="mb-3">
        <Text className="text-lg font-semibold text-text-primary">
          {t('screens.library.create', { defaultValue: 'Create' })}
        </Text>
      </View>

      <View
        testID="library-create-grid"
        className="flex-row flex-wrap justify-between mb-6"
        onLayout={({ nativeEvent }) => setGridWidth(nativeEvent.layout.width)}
      >
        <CreateTile
          icon="food"
          title={t('screens.library.food', { defaultValue: 'Food' })}
          subtitle={t('screens.library.manualEntry', {
            defaultValue: 'Manual entry',
          })}
          disabled={isNavigationLocked}
          onPress={() =>
            runNavigationAction(() =>
              navigation.navigate('FoodForm', {
                mode: 'create-food',
                pickerMode: 'library',
              })
            )
          }
          className={tileClass}
        />
        <CreateTile
          icon="meal"
          title={t('screens.library.meal', { defaultValue: 'Meal' })}
          subtitle={t('screens.library.groupFoods', {
            defaultValue: 'Group foods',
          })}
          disabled={isNavigationLocked}
          onPress={() =>
            runNavigationAction(() => navigation.navigate('MealAdd'))
          }
          className={tileClass}
        />
        <CreateTile
          icon="exercise-weights"
          title={t('screens.library.exercise', { defaultValue: 'Exercise' })}
          subtitle={t('screens.library.manualEntry', {
            defaultValue: 'Manual entry',
          })}
          disabled={isNavigationLocked}
          onPress={() =>
            runNavigationAction(() =>
              navigation.navigate('ExerciseForm', { mode: 'create-exercise' })
            )
          }
          className={tileClass}
        />
        <CreateTile
          icon="bookmark-filled"
          title={t('screens.library.workoutPreset', {
            defaultValue: 'Workout preset',
          })}
          subtitle={t('screens.library.exerciseRoutine', {
            defaultValue: 'Exercise routine',
          })}
          disabled={isNavigationLocked}
          onPress={() =>
            runNavigationAction(() =>
              navigation.navigate('WorkoutPresetForm', {
                mode: 'create-preset',
              })
            )
          }
          className={tileClass}
        />
      </View>

      <LibraryBrowseGroup
        title={t('screens.library.groups.food', {
          defaultValue: 'Food & drink',
        })}
        rows={[
          {
            key: 'foods',
            title: t('screens.library.foods', { defaultValue: 'Foods' }),
            count: foodsCount ?? '-',
            onPress: () => navigation.navigate('FoodsLibrary'),
          },
          {
            key: 'meals',
            title: t('screens.library.meals', { defaultValue: 'Meals' }),
            count: meals.length,
            onPress: () => navigation.navigate('MealsLibrary'),
          },
          {
            key: 'mealPlans',
            title: t('screens.library.mealPlans', {
              defaultValue: 'Meal plans',
            }),
            subtitle: t('screens.library.mealPlansSubtitle', {
              defaultValue: 'Repeat meals on selected days',
            }),
            onPress: () => navigation.navigate('MealPlans'),
          },
          {
            key: 'shoppingList',
            title: t('screens.library.shoppingList', {
              defaultValue: 'Shopping list',
            }),
            subtitle: t('screens.library.shoppingListSubtitle', {
              defaultValue: 'What to buy for your recipes',
            }),
            onPress: () => navigation.navigate('ShoppingList'),
          },
          {
            key: 'waterContainers',
            title: t('screens.library.waterContainers', {
              defaultValue: 'Water containers',
            }),
            subtitle: t('screens.library.waterContainersSubtitle', {
              defaultValue: 'Bottles, glasses, and drinks linked to foods',
            }),
            count: waterContainers.length,
            onPress: () => navigation.navigate('WaterContainers'),
          },
        ]}
      />
      <LibraryBrowseGroup
        title={t('screens.library.groups.training', {
          defaultValue: 'Training',
        })}
        rows={[
          {
            key: 'exercises',
            title: t('screens.library.exercises', {
              defaultValue: 'Exercises',
            }),
            count: exercisesCount ?? '-',
            onPress: () => navigation.navigate('ExercisesLibrary'),
          },
          {
            key: 'workoutPresets',
            title: t('screens.library.workoutPresets', {
              defaultValue: 'Workout presets',
            }),
            count: presetsCount ?? '-',
            onPress: () => navigation.navigate('WorkoutPresetsLibrary'),
          },
          {
            key: 'workoutPlans',
            title: t('screens.library.workoutPlans', {
              defaultValue: 'Workout plans',
            }),
            subtitle: t('screens.library.workoutPlansSubtitle', {
              defaultValue: 'Schedule workouts across the week',
            }),
            onPress: () => navigation.navigate('WorkoutPlans'),
          },
          {
            key: 'workoutSplits',
            title: t('screens.library.workoutSplits', {
              defaultValue: 'Workout programs',
            }),
            subtitle: t('screens.library.workoutSplitsSubtitle', {
              defaultValue:
                'Ready-made splits like full body, upper/lower and push/pull/legs',
            }),
            onPress: () => navigation.navigate('WorkoutSplits'),
          },
          {
            key: 'races',
            title: t('screens.library.races', { defaultValue: 'Races' }),
            subtitle: t('screens.library.racesSubtitle', {
              defaultValue: 'Coming races, results and bests',
            }),
            onPress: () => navigation.navigate('Races'),
          },
          {
            key: 'runPrograms',
            title: t('screens.library.runPrograms', {
              defaultValue: 'Training programs',
            }),
            subtitle: activeProgram
              ? t('screens.library.runProgramsActive', {
                  name: programTitle(t, activeProgram.program),
                  progress: t('recordActivity.program.workoutsDone', {
                    done: activeProgram.done,
                    total: activeProgram.total,
                    defaultValue: '{{done}} of {{total}} workouts',
                  }),
                  defaultValue: '{{name}} · {{progress}}',
                })
              : t('screens.library.runProgramsSubtitle', {
                  defaultValue:
                    'Run and walk plans from Beginner 5K to marathon',
                }),
            onPress: () => navigation.navigate('RunPrograms'),
          },
          {
            key: 'trainingCalendar',
            title: t('screens.library.trainingCalendar', {
              defaultValue: 'Training calendar',
            }),
            subtitle: t('screens.library.trainingCalendarSubtitle', {
              defaultValue: 'Planned and completed workouts, and load by sport',
            }),
            onPress: () => navigation.navigate('TrainingCalendar'),
          },
          {
            key: 'routes',
            title: t('screens.library.routes', { defaultValue: 'Routes' }),
            subtitle: t('screens.library.routesSubtitle', {
              defaultValue: 'Draw, import and save routes to follow',
            }),
            onPress: () => navigation.navigate('Routes'),
          },
          {
            key: 'fuelingPlan',
            title: t('screens.library.fuelingPlan', {
              defaultValue: 'Fueling plan',
            }),
            subtitle: t('screens.library.fuelingPlanSubtitle', {
              defaultValue: 'Carbs and reminders for long runs and races',
            }),
            onPress: () => navigation.navigate('FuelingPlan'),
          },
          {
            key: 'equipment',
            title: t('screens.library.equipment', {
              defaultValue: 'Equipment',
            }),
            subtitle: t('screens.library.equipmentSubtitle', {
              defaultValue: 'Shoes and other gear',
            }),
            onPress: () => navigation.navigate('Equipment'),
          },
        ]}
      />
      <LibraryBrowseGroup
        title={t('screens.library.groups.health', { defaultValue: 'Health' })}
        rows={[
          medicationsOn && {
            key: 'medications',
            title: t('screens.library.medications', {
              defaultValue: 'Medications',
            }),
            count: medications?.length ?? '-',
            onPress: () => navigation.navigate('MedicationsList'),
          },
          isFeatureOn('bloodPressure') && {
            key: 'bloodPressure',
            title: t('screens.library.bloodPressure', {
              defaultValue: 'Blood pressure',
            }),
            subtitle: t('screens.library.bloodPressureSubtitle', {
              defaultValue: 'Readings, averages and trend',
            }),
            onPress: () => navigation.navigate('BloodPressure'),
          },
          isFeatureOn('labResults') && {
            key: 'labResults',
            title: t('screens.library.labResults', {
              defaultValue: 'Lab results',
            }),
            subtitle: t('screens.library.labResultsSubtitle', {
              defaultValue: 'Blood tests and other markers over time',
            }),
            onPress: () => navigation.navigate('LabResults'),
          },
          isFeatureOn('injuries') && {
            key: 'injuries',
            title: t('injuries.title', { defaultValue: 'Injuries' }),
            subtitle: t('screens.library.injuriesSubtitle', {
              defaultValue: 'Pain ratings beside your running and lifting',
            }),
            onPress: () => navigation.navigate('Injuries'),
          },
          isFeatureOn('immunizations') && {
            key: 'immunizations',
            title: t('screens.library.immunizations', {
              defaultValue: 'Immunizations',
            }),
            subtitle: t('screens.library.immunizationsSubtitle', {
              defaultValue: 'Vaccines you have had and when the next is due',
            }),
            onPress: () => navigation.navigate('Immunizations'),
          },
        ]}
      />
      <LibraryBrowseGroup
        title={t('screens.library.groups.progress', {
          defaultValue: 'Progress',
        })}
        rows={[
          {
            key: 'reports',
            title: t('screens.library.reports', { defaultValue: 'Reports' }),
            subtitle: t('screens.library.reportsSubtitle', {
              defaultValue: 'Nutrition, sleep, mood and exercise trends',
            }),
            onPress: () => navigation.navigate('Reports'),
          },
          {
            key: 'personalRecords',
            title: t('screens.library.personalRecords', {
              defaultValue: 'Personal records',
            }),
            subtitle: t('screens.library.personalRecordsSubtitle', {
              defaultValue: 'Your best 1 km, 5 km, 10 km and more',
            }),
            onPress: () => navigation.navigate('PersonalRecords'),
          },
          ...(achievements.isAvailable
            ? [
                {
                  key: 'achievements',
                  title: t('achievements.title', {
                    defaultValue: 'Achievements',
                  }),
                  subtitle: t('screens.library.achievementsSubtitle', {
                    defaultValue: 'Your level, badges, quests and events',
                  }),
                  onPress: () => navigation.navigate('Achievements'),
                },
              ]
            : []),
          ...(social.isAvailable
            ? [
                {
                  key: 'social',
                  title: t('social.title', { defaultValue: 'Social' }),
                  subtitle: t('screens.library.socialSubtitle', {
                    defaultValue: 'Share workouts and meals, and follow others',
                  }),
                  onPress: () => navigation.navigate('Social'),
                },
              ]
            : []),
          {
            key: 'challenges',
            title: t('screens.library.challenges', {
              defaultValue: 'Challenges',
            }),
            subtitle: t('screens.library.challengesSubtitle', {
              defaultValue: 'Group leaderboards with friends and family',
            }),
            onPress: () => navigation.navigate('Challenges'),
          },
        ]}
      />

      <View className="mb-3">
        <Text className="text-lg font-semibold text-text-primary">
          {t('screens.library.recentlyLogged', {
            defaultValue: 'Recently Logged',
          })}
        </Text>
      </View>

      <View className="bg-surface rounded-xl overflow-hidden shadow-sm">
        {isRecentLoading ? (
          <View className="px-4 py-8 items-center">
            <ActivityIndicator size="small" color="#6B7280" />
            <Text className="text-text-secondary text-sm mt-3">
              {t('screens.library.loadingRecentItems', {
                defaultValue: 'Loading recent items...',
              })}
            </Text>
          </View>
        ) : showRecentError ? (
          <View className="px-4 py-6 items-start">
            <Text className="text-text-secondary text-sm">
              {t('screens.library.failedRecentItems', {
                defaultValue: 'Failed to load recent items.',
              })}
            </Text>
            <Button
              variant="link"
              className="px-0 py-0 mt-3"
              textClassName="text-sm"
              onPress={retryRecent}
            >
              {t('common.retry', { defaultValue: 'Retry' })}
            </Button>
          </View>
        ) : recentItems.length > 0 ? (
          recentItems.map((item, index) => {
            const showDivider = index < recentItems.length - 1;
            if (item.type === 'meal') {
              return (
                <MealLibraryRow
                  key={`meal-${item.data.id}`}
                  meal={item.data}
                  isFavorite={favoriteMealIds.has(item.data.id)}
                  showDivider={showDivider}
                  onPress={() =>
                    navigation.navigate('MealDetail', {
                      mealId: item.data.id,
                      initialMeal: item.data,
                    })
                  }
                />
              );
            }
            if (item.type === 'food') {
              return (
                <FoodLibraryRow
                  key={`food-${item.data.id}`}
                  food={item.data}
                  isFavorite={favoriteFoodIds.has(item.data.id)}
                  showDivider={showDivider}
                  onPress={() =>
                    navigation.navigate('FoodDetail', {
                      item: foodItemToFoodInfo(item.data),
                    })
                  }
                />
              );
            }
            return (
              <Pressable
                key={`exercise-${item.data.id}`}
                className={`px-4 py-3 ${showDivider ? 'border-b border-border-subtle' : ''}`}
                onPress={() =>
                  navigation.navigate('ExerciseDetail', { item: item.data })
                }
                style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
              >
                <Text className="text-text-primary text-base font-medium">
                  {item.data.name}
                </Text>
                {item.data.category ? (
                  <Text className="text-text-secondary text-sm mt-0.5">
                    {item.data.category}
                  </Text>
                ) : null}
              </Pressable>
            );
          })
        ) : (
          <View className="px-4 py-6">
            <Text className="text-text-primary text-base font-medium">
              {t('screens.library.noRecentItems', {
                defaultValue: 'No recent items yet',
              })}
            </Text>
            <Text className="text-text-secondary text-sm mt-1">
              {t('screens.library.recentItemsHint', {
                defaultValue:
                  'Foods, meals, and exercises you log will appear here for quick access.',
              })}
            </Text>
          </View>
        )}
      </View>
    </ScrollView>
  );
};

export default LibraryScreen;
