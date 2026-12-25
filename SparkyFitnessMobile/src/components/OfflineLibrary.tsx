import { useHideTabBarOnScroll } from '../hooks/useHideTabBarOnScroll';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LibraryBrowseGroup from './LibraryBrowseGroup';
import OfflineBanner from './OfflineBanner';
import { useActiveWorkoutBarPadding } from './ActiveWorkoutBar';
import { useNativeIOSTabsActive } from '../services/nativeTabBarPreference';

/**
 * The Library tab while the server cannot be reached (#1983). Only what the
 * phone has saved is offered: the workout presets, the exercise library and
 * the foods and meals kept on it, and the training programs and calendar
 * (to read; changing them needs the server).
 * Everything else in the Library needs the server, so one line says so
 * instead of a screen of disabled rows.
 */
const OfflineLibrary: React.FC<{
  onOpenWorkoutPresets: () => void;
  onOpenExercises: () => void;
  onOpenFoods: () => void;
  onOpenMeals: () => void;
  onOpenShoppingList?: () => void;
  onOpenTrainingPrograms: () => void;
  onOpenTrainingCalendar: () => void;
  /** A pushed screen covers no tab, so its scrolling leaves the tab bar alone. */
  pushed?: boolean;
}> = ({
  onOpenWorkoutPresets,
  onOpenExercises,
  onOpenFoods,
  onOpenMeals,
  onOpenShoppingList,
  onOpenTrainingPrograms,
  onOpenTrainingCalendar,
  pushed = false,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const usesNativeTabs = useNativeIOSTabsActive();
  const activeWorkoutBarPadding = useActiveWorkoutBarPadding();
  const onTabBarScroll = useHideTabBarOnScroll();

  const foodRows = [
    {
      key: 'foods',
      title: t('screens.library.foods', { defaultValue: 'Foods' }),
      onPress: onOpenFoods,
    },
    {
      key: 'meals',
      title: t('screens.library.meals', { defaultValue: 'Meals' }),
      onPress: onOpenMeals,
    },
    onOpenShoppingList !== undefined && {
      key: 'shoppingList',
      title: t('screens.library.shoppingList', {
        defaultValue: 'Shopping list',
      }),
      onPress: onOpenShoppingList,
    },
  ];
  const trainingRows = [
    {
      key: 'exercises',
      title: t('screens.library.exercises', { defaultValue: 'Exercises' }),
      onPress: onOpenExercises,
    },
    {
      key: 'workoutPresets',
      title: t('screens.library.workoutPresets', {
        defaultValue: 'Workout presets',
      }),
      onPress: onOpenWorkoutPresets,
    },
    {
      key: 'runPrograms',
      title: t('screens.library.runPrograms', {
        defaultValue: 'Training programs',
      }),
      onPress: onOpenTrainingPrograms,
    },
    {
      key: 'trainingCalendar',
      title: t('screens.library.trainingCalendar', {
        defaultValue: 'Training calendar',
      }),
      onPress: onOpenTrainingCalendar,
    },
  ];

  // One scroll view holds the banner too, so under iOS native tabs the large
  // title and its inset adjust it like the online Library.
  return (
    <ScrollView
      onScroll={pushed ? undefined : onTabBarScroll}
      scrollEventThrottle={16}
      className="flex-1 bg-background"
      style={{ flex: 1 }}
      contentContainerStyle={{
        paddingBottom: insets.bottom + activeWorkoutBarPadding + 16,
      }}
      contentInsetAdjustmentBehavior={usesNativeTabs ? 'automatic' : 'never'}
      automaticallyAdjustsScrollIndicatorInsets={usesNativeTabs}
      testID="offline-library"
    >
      <OfflineBanner />
      <View style={{ padding: 16 }}>
        <Text className="text-text-secondary text-sm mb-4">
          {t('offline.libraryNote', {
            defaultValue:
              'Workouts, exercises, foods, meals, training programs and the training calendar saved on this phone are available offline. Programs and plans can be changed once you are connected. Everything else in the Library needs a connection.',
          })}
        </Text>
        <LibraryBrowseGroup
          title={t('screens.library.groups.food', {
            defaultValue: 'Food & drink',
          })}
          rows={foodRows}
          testIDPrefix="offline-library"
        />
        <LibraryBrowseGroup
          title={t('screens.library.groups.training', {
            defaultValue: 'Training',
          })}
          rows={trainingRows}
          testIDPrefix="offline-library"
        />
      </View>
    </ScrollView>
  );
};

export default OfflineLibrary;
