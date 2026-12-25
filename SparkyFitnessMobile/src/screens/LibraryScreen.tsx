import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  View,
  Text,
  ScrollView,
  ActivityIndicator,
  Pressable,
  RefreshControl,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { useCSSVariable } from 'uniwind';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import {
  useNativeIOSHeadersActive,
  useNativeIOSTabsActive,
} from '../services/nativeTabBarPreference';
import { useVerticalBar } from '../hooks/useVerticalBar';
import { useNavigationActionGuard } from '../hooks/useNavigationActionGuard';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { useSocialStatus } from '../hooks/useSocial';
import Button from '../components/ui/Button';
import CreateTile from '../components/CreateTile';
import FoodLibraryRow from '../components/FoodLibraryRow';
import Icon from '../components/Icon';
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
  const insets = useSafeAreaInsets();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding();
  const usesNativeTabs = useNativeIOSTabsActive();
  const usesNativeHeader = useNativeIOSHeadersActive();
  // Only the tab itself pads for the status bar; a pushed screen's header has.
  const ownsTopInset = !pushed && !usesNativeTabs;
  // The system adjusts the scroll insets under a native bar.
  const nativeChrome = pushed ? usesNativeHeader : usesNativeTabs;
  const verticalBar = useVerticalBar();
  const accentColor = useCSSVariable('--color-accent-primary') as string;
  const mutedColor = useCSSVariable('--color-text-muted') as string;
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

  // A server that is set up but not answering: offer what the phone has saved.
  if (connectionStatus === 'unreachable') {
    return (
      <View
        className="flex-1 bg-background"
        style={ownsTopInset ? { paddingTop: insets.top } : undefined}
      >
        <OfflineLibrary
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

      <View className="flex-row flex-wrap justify-between mb-6">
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
          className="w-[48%] mb-3"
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
          className="w-[48%] mb-3"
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
          className="w-[48%] mb-3"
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
          className="w-[48%] mb-3"
        />
      </View>

      <View className="mb-3">
        <Text className="text-lg font-semibold text-text-primary">
          {t('screens.library.browse', { defaultValue: 'Browse' })}
        </Text>
      </View>

      <View className="bg-surface rounded-xl mb-6 shadow-sm overflow-hidden">
        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('FoodsLibrary')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <Text className="text-base font-semibold text-text-primary">
            {t('screens.library.foods', { defaultValue: 'Foods' })}
          </Text>
          <View className="flex-row items-center">
            <Text className="text-text-secondary text-base mr-2">
              {foodsCount ?? '-'}
            </Text>
            <Icon name="chevron-forward" size={20} color="#999" />
          </View>
        </Pressable>

        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('MealsLibrary')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <Text className="text-base font-semibold text-text-primary">
            {t('screens.library.meals', { defaultValue: 'Meals' })}
          </Text>
          <View className="flex-row items-center">
            <Text className="text-text-secondary text-base mr-2">
              {meals.length}
            </Text>
            <Icon name="chevron-forward" size={20} color="#999" />
          </View>
        </Pressable>
        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('ShoppingList')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <View className="flex-1 mr-3">
            <Text className="text-base font-semibold text-text-primary">
              {t('screens.library.shoppingList', {
                defaultValue: 'Shopping list',
              })}
            </Text>
            <Text className="text-sm text-text-secondary mt-0.5">
              {t('screens.library.shoppingListSubtitle', {
                defaultValue: 'What to buy for your recipes',
              })}
            </Text>
          </View>
          <Icon name="chevron-forward" size={20} color="#999" />
        </Pressable>
        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('MealPlans')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <View className="flex-1 mr-3">
            <Text className="text-base font-semibold text-text-primary">
              {t('screens.library.mealPlans', { defaultValue: 'Meal plans' })}
            </Text>
            <Text className="text-sm text-text-secondary mt-0.5">
              {t('screens.library.mealPlansSubtitle', {
                defaultValue: 'Repeat meals on selected days',
              })}
            </Text>
          </View>
          <Icon name="chevron-forward" size={20} color="#999" />
        </Pressable>
        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('WorkoutPlans')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <View className="flex-1 mr-3">
            <Text className="text-base font-semibold text-text-primary">
              {t('screens.library.workoutPlans', {
                defaultValue: 'Workout plans',
              })}
            </Text>
            <Text className="text-sm text-text-secondary mt-0.5">
              {t('screens.library.workoutPlansSubtitle', {
                defaultValue: 'Schedule workouts across the week',
              })}
            </Text>
          </View>
          <Icon name="chevron-forward" size={20} color="#999" />
        </Pressable>
        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('FuelingPlan')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <View className="flex-1 mr-3">
            <Text className="text-base font-semibold text-text-primary">
              {t('screens.library.fuelingPlan', {
                defaultValue: 'Fueling plan',
              })}
            </Text>
            <Text className="text-sm text-text-secondary mt-0.5">
              {t('screens.library.fuelingPlanSubtitle', {
                defaultValue: 'Carbs and reminders for long runs and races',
              })}
            </Text>
          </View>
          <Icon name="chevron-forward" size={20} color="#999" />
        </Pressable>
        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('WorkoutSplits')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <View className="flex-1 mr-3">
            <Text className="text-base font-semibold text-text-primary">
              {t('screens.library.workoutSplits', {
                defaultValue: 'Workout programs',
              })}
            </Text>
            <Text className="text-sm text-text-secondary mt-0.5">
              {t('screens.library.workoutSplitsSubtitle', {
                defaultValue:
                  'Ready-made splits like full body, upper/lower and push/pull/legs',
              })}
            </Text>
          </View>
          <Icon name="chevron-forward" size={20} color={mutedColor} />
        </Pressable>
        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('TrainingCalendar')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <View className="flex-1 mr-3">
            <Text className="text-base font-semibold text-text-primary">
              {t('screens.library.trainingCalendar', {
                defaultValue: 'Training calendar',
              })}
            </Text>
            <Text className="text-sm text-text-secondary mt-0.5">
              {t('screens.library.trainingCalendarSubtitle', {
                defaultValue:
                  'Planned and completed workouts, and load by sport',
              })}
            </Text>
          </View>
          <Icon name="chevron-forward" size={20} color={mutedColor} />
        </Pressable>
        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('RunPrograms')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <View className="flex-1 mr-3">
            <Text className="text-base font-semibold text-text-primary">
              {t('screens.library.runPrograms', {
                defaultValue: 'Training programs',
              })}
            </Text>
            <Text className="text-sm text-text-secondary mt-0.5">
              {activeProgram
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
                  })}
            </Text>
          </View>
          <Icon name="chevron-forward" size={20} color="#999" />
        </Pressable>
        {social.isAvailable && (
          <Pressable
            className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
            onPress={() => navigation.navigate('Social')}
            style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
            accessibilityRole="button"
          >
            <View className="flex-1 mr-3">
              <Text className="text-base font-semibold text-text-primary">
                {t('social.title', { defaultValue: 'Social' })}
              </Text>
              <Text className="text-sm text-text-secondary mt-0.5">
                {t('screens.library.socialSubtitle', {
                  defaultValue: 'Share workouts and meals, and follow others',
                })}
              </Text>
            </View>
            <Icon name="chevron-forward" size={20} color={mutedColor} />
          </Pressable>
        )}
        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('Challenges')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <View className="flex-1 mr-3">
            <Text className="text-base font-semibold text-text-primary">
              {t('screens.library.challenges', {
                defaultValue: 'Challenges',
              })}
            </Text>
            <Text className="text-sm text-text-secondary mt-0.5">
              {t('screens.library.challengesSubtitle', {
                defaultValue: 'Group leaderboards with friends and family',
              })}
            </Text>
          </View>
          <Icon name="chevron-forward" size={20} color="#999" />
        </Pressable>
        {isFeatureOn('bloodPressure') && (
          <Pressable
            className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
            onPress={() => navigation.navigate('BloodPressure')}
            style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
            accessibilityRole="button"
            accessibilityLabel={t('screens.library.bloodPressure', {
              defaultValue: 'Blood pressure',
            })}
          >
            <View className="flex-1 mr-3">
              <Text className="text-base font-semibold text-text-primary">
                {t('screens.library.bloodPressure', {
                  defaultValue: 'Blood pressure',
                })}
              </Text>
              <Text className="text-sm text-text-secondary mt-0.5">
                {t('screens.library.bloodPressureSubtitle', {
                  defaultValue: 'Readings, averages and trend',
                })}
              </Text>
            </View>
            <Icon name="chevron-forward" size={20} color="#999" />
          </Pressable>
        )}
        {isFeatureOn('labResults') && (
          <Pressable
            className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
            onPress={() => navigation.navigate('LabResults')}
            style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
          >
            <View className="flex-1 mr-3">
              <Text className="text-base font-semibold text-text-primary">
                {t('screens.library.labResults', {
                  defaultValue: 'Lab results',
                })}
              </Text>
              <Text className="text-sm text-text-secondary mt-0.5">
                {t('screens.library.labResultsSubtitle', {
                  defaultValue: 'Blood tests and other markers over time',
                })}
              </Text>
            </View>
            <Icon name="chevron-forward" size={20} color="#999" />
          </Pressable>
        )}
        {isFeatureOn('immunizations') && (
          <Pressable
            className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
            onPress={() => navigation.navigate('Immunizations')}
            style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
          >
            <View className="flex-1 mr-3">
              <Text className="text-base font-semibold text-text-primary">
                {t('screens.library.immunizations', {
                  defaultValue: 'Immunizations',
                })}
              </Text>
              <Text className="text-sm text-text-secondary mt-0.5">
                {t('screens.library.immunizationsSubtitle', {
                  defaultValue:
                    'Vaccines you have had and when the next is due',
                })}
              </Text>
            </View>
            <Icon name="chevron-forward" size={20} color="#999" />
          </Pressable>
        )}
        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('Routes')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <View className="flex-1 mr-3">
            <Text className="text-base font-semibold text-text-primary">
              {t('screens.library.routes', { defaultValue: 'Routes' })}
            </Text>
            <Text className="text-sm text-text-secondary mt-0.5">
              {t('screens.library.routesSubtitle', {
                defaultValue: 'Draw, import and save routes to follow',
              })}
            </Text>
          </View>
          <Icon name="chevron-forward" size={20} color="#999" />
        </Pressable>
        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('PersonalRecords')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <View className="flex-1 mr-3">
            <Text className="text-base font-semibold text-text-primary">
              {t('screens.library.personalRecords', {
                defaultValue: 'Personal records',
              })}
            </Text>
            <Text className="text-sm text-text-secondary mt-0.5">
              {t('screens.library.personalRecordsSubtitle', {
                defaultValue: 'Your best 1 km, 5 km, 10 km and more',
              })}
            </Text>
          </View>
          <Icon name="chevron-forward" size={20} color="#999" />
        </Pressable>
        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('ExercisesLibrary')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <Text className="text-base font-semibold text-text-primary">
            {t('screens.library.exercises', { defaultValue: 'Exercises' })}
          </Text>
          <View className="flex-row items-center">
            <Text className="text-text-secondary text-base mr-2">
              {exercisesCount ?? '-'}
            </Text>
            <Icon name="chevron-forward" size={20} color="#999" />
          </View>
        </Pressable>
        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('WorkoutPresetsLibrary')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <Text className="text-base font-semibold text-text-primary">
            {t('screens.library.workoutPresets', {
              defaultValue: 'Workout presets',
            })}
          </Text>
          <View className="flex-row items-center">
            <Text className="text-text-secondary text-base mr-2">
              {presetsCount ?? '-'}
            </Text>
            <Icon name="chevron-forward" size={20} color="#999" />
          </View>
        </Pressable>
        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('Equipment')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <View className="flex-1 mr-3">
            <Text className="text-base font-semibold text-text-primary">
              {t('screens.library.equipment', { defaultValue: 'Equipment' })}
            </Text>
            <Text className="text-sm text-text-secondary mt-0.5">
              {t('screens.library.equipmentSubtitle', {
                defaultValue: 'Shoes and other gear',
              })}
            </Text>
          </View>
          <Icon name="chevron-forward" size={20} color="#999" />
        </Pressable>
        <Pressable
          className="px-4 py-4 flex-row items-center justify-between border-b border-border-subtle"
          onPress={() => navigation.navigate('Reports')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <View className="flex-1 mr-3">
            <Text className="text-base font-semibold text-text-primary">
              {t('screens.library.reports', { defaultValue: 'Reports' })}
            </Text>
            <Text className="text-sm text-text-secondary mt-0.5">
              {t('screens.library.reportsSubtitle', {
                defaultValue: 'Nutrition, sleep, mood and exercise trends',
              })}
            </Text>
          </View>
          <Icon name="chevron-forward" size={20} color="#999" />
        </Pressable>
        {/* The last row has no divider: this one, while Medications is off. */}
        <Pressable
          className={`px-4 py-4 flex-row items-center justify-between ${medicationsOn ? 'border-b border-border-subtle' : ''}`}
          onPress={() => navigation.navigate('WaterContainers')}
          style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
        >
          <View className="flex-1 mr-3">
            <Text className="text-base font-semibold text-text-primary">
              {t('screens.library.waterContainers', {
                defaultValue: 'Water containers',
              })}
            </Text>
            <Text className="text-sm text-text-secondary mt-0.5">
              {t('screens.library.waterContainersSubtitle', {
                defaultValue: 'Bottles, glasses, and drinks linked to foods',
              })}
            </Text>
          </View>
          <View className="flex-row items-center">
            <Text className="text-text-secondary text-base mr-2">
              {waterContainers.length}
            </Text>
            <Icon name="chevron-forward" size={20} color="#999" />
          </View>
        </Pressable>
        {medicationsOn && (
          <Pressable
            className="px-4 py-4 flex-row items-center justify-between"
            onPress={() => navigation.navigate('MedicationsList')}
            style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
          >
            <Text className="text-base font-semibold text-text-primary">
              {t('screens.library.medications', {
                defaultValue: 'Medications',
              })}
            </Text>
            <View className="flex-row items-center">
              <Text className="text-text-secondary text-base mr-2">
                {medications?.length ?? '-'}
              </Text>
              <Icon name="chevron-forward" size={20} color="#999" />
            </View>
          </Pressable>
        )}
      </View>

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
