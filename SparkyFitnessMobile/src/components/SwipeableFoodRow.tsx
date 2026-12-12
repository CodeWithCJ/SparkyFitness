import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, View, Text, TouchableOpacity } from 'react-native';
import Button from './ui/Button';
import { useNavigation } from '@react-navigation/native';
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import Animated from 'react-native-reanimated';
import { DeleteRowAction } from './SwipeableDeleteRow';
import { useRowCollapse } from '../hooks/useRowCollapse';
import { useDeleteFoodEntry } from '../hooks/useDeleteFoodEntry';
import { isPendingEntryId } from '../offline/foodEntryHandOver';
import { useDeleteFoodEntryMeal } from '../hooks/useDeleteFoodEntryMeal';
import { usePreferences } from '../hooks/usePreferences';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { energyUnitLabel, roundedEnergy } from '../utils/energyUnit';
import type { FoodEntry } from '../types/foodEntries';
import type { EntryNutrition } from '../utils/mealNutrition';
import { formatTimeLabel } from '../utils/entryTimeDisplay';
import FoodThumbnail from './FoodThumbnail';
import { useFoodImageSourceContext } from './FoodImageSourceProvider';
import { diaryEntryImage, diaryEntryImages } from '../utils/foodImages';
import { useOpenLightbox } from './LightboxProvider';
import AllergenBadges from './AllergenBadges';

export interface FoodRowSelection {
  active: boolean;
  selected: boolean;
  onToggle?: () => void;
}

interface SwipeableFoodRowProps {
  entry: FoodEntry;
  nutrition: EntryNutrition;
  onAdjustServing?: (entry: FoodEntry) => void;
  selection?: FoodRowSelection;
  /**
   * When true, an entry without a photo still renders a matching-size
   * placeholder tile inside the row pressable so rows in a meal with mixed
   * photos line up evenly. Defaults to false so photo-free meals stay compact.
   */
  reserveThumbnailSpace?: boolean;
}

const SwipeableFoodRow: React.FC<SwipeableFoodRowProps> = ({
  entry,
  nutrition,
  onAdjustServing,
  selection,
  reserveThumbnailSpace = false,
}) => {
  const { t } = useTranslation();
  const { preferences } = usePreferences();
  const energyUnit = useEnergyUnit();
  const navigation = useNavigation();
  const swipeableRef = useRef<SwipeableMethods>(null);
  const selecting = selection?.active === true;
  useEffect(() => {
    if (selecting) swipeableRef.current?.close();
  }, [selecting]);
  const invalidateCacheRef = useRef<() => void>(() => {});
  const { collapse, handleLayout, animatedStyle } = useRowCollapse(() =>
    invalidateCacheRef.current()
  );

  const isMealComponent = !!entry.food_entry_meal_id;
  // A waiting entry is not on the server, so there is no detail to open. The
  // amount can still be changed and the entry (or its whole logged meal)
  // deleted: both are kept on the phone and upload later.
  const getImageSource = useFoodImageSourceContext();
  const entryImage = diaryEntryImage(entry);
  const thumbnailVariant = isMealComponent ? 'meal' : 'food';
  const openLightbox = useOpenLightbox();

  const onDeleteSuccess = () => {
    swipeableRef.current?.close();
    collapse();
  };

  const foodEntryDelete = useDeleteFoodEntry({
    entryId: entry.id,
    entryDate: entry.entry_date,
    onSuccess: onDeleteSuccess,
  });

  const mealDelete = useDeleteFoodEntryMeal({
    mealId: entry.food_entry_meal_id ?? '',
    entryDate: entry.entry_date,
    onSuccess: onDeleteSuccess,
  });

  const confirmAndDelete = isMealComponent
    ? mealDelete.confirmAndDelete
    : foodEntryDelete.confirmAndDelete;
  const deleteEntry = isMealComponent
    ? mealDelete.deleteEntry
    : foodEntryDelete.deleteEntry;

  // Keep the latest invalidateCache in a ref so the post-collapse callback
  // (run via runOnJS after the delete) always invokes the current one. Written
  // in an effect rather than during render so the value stays mutable to
  // React's compiler.
  useEffect(() => {
    invalidateCacheRef.current = isMealComponent
      ? mealDelete.invalidateCache
      : foodEntryDelete.invalidateCache;
  }, [
    isMealComponent,
    mealDelete.invalidateCache,
    foodEntryDelete.invalidateCache,
  ]);

  const renderRightActions = () => (
    <DeleteRowAction
      onPress={confirmAndDelete}
      className="ml-4"
      accessibilityLabel={t('foodRow.deleteFood', {
        defaultValue: 'Delete food',
      })}
    />
  );

  const canQuickAdjust =
    !isMealComponent && !!onAdjustServing && Number(entry.serving_size) > 0;
  const name =
    entry.food_name ||
    t('foodRow.unknownFood', { defaultValue: 'Unknown food' });
  const timeLabel = formatTimeLabel(entry.entry_time, preferences?.time_format);

  // A waiting entry has no server copy to open. A logged meal's components
  // open the meal, which the phone keeps for the last week.
  const detailAvailable = !isPendingEntryId(entry.id);

  const handlePress = () => {
    if (!detailAvailable) {
      // No detail screen here; the row opens the amount sheet instead.
      if (canQuickAdjust) onAdjustServing!(entry);
      return;
    }
    if (isMealComponent && entry.food_entry_meal_id) {
      navigation.navigate('EditLoggedMeal', {
        foodEntryMealId: entry.food_entry_meal_id,
      });
      return;
    }
    navigation.navigate('FoodEntryView', { entry });
  };

  const handleLongPress = () => {
    const buttons: {
      text: string;
      style?: 'cancel' | 'destructive';
      onPress?: () => void;
    }[] = [];
    if (canQuickAdjust) {
      buttons.push({
        text: t('foodRow.adjustServing', { defaultValue: 'Adjust serving' }),
        onPress: () => onAdjustServing!(entry),
      });
    }
    buttons.push({
      text: t('common.delete', { defaultValue: 'Delete' }),
      style: 'destructive',
      onPress: deleteEntry,
    });
    buttons.push({
      text: t('common.cancel', { defaultValue: 'Cancel' }),
      style: 'cancel',
    });
    Alert.alert(name, undefined, buttons);
  };

  return (
    <Animated.View style={animatedStyle} onLayout={handleLayout}>
      <ReanimatedSwipeable
        ref={swipeableRef}
        enabled={!selecting}
        renderRightActions={selecting ? undefined : renderRightActions}
        overshootRight={false}
        rightThreshold={40}
      >
        <View
          className={`py-1.5 flex-row items-center ${selection?.selected ? 'bg-accent-primary/10' : 'bg-surface'}`}
        >
          {/* Real photos stay a sibling pressable so tapping opens the lightbox.
              When a meal has mixed photos, entries without one render a
              matching-size decorative placeholder inside the row pressable so
              rows line up without leaving a dead tap zone. */}
          {entryImage ? (
            <FoodThumbnail
              image={entryImage}
              getImageSource={getImageSource}
              size={56}
              variant={thumbnailVariant}
              showFallback={reserveThumbnailSpace}
              style={{ marginRight: 8 }}
              onPress={
                selecting
                  ? undefined
                  : () => openLightbox(diaryEntryImages(entry), 0, name)
              }
            />
          ) : null}
          <TouchableOpacity
            className="flex-1 mr-2 flex-row items-center gap-2"
            activeOpacity={0.7}
            accessibilityRole={selecting ? 'checkbox' : undefined}
            accessibilityState={
              selecting
                ? { checked: selection.selected, disabled: !selection.onToggle }
                : undefined
            }
            disabled={selecting && !selection.onToggle}
            onPress={
              selecting
                ? selection.onToggle
                : detailAvailable || canQuickAdjust
                  ? handlePress
                  : undefined
            }
            // Keep the long-press handler when selection starts so releasing
            // the same gesture does not also trigger a tap.
            onLongPress={
              selection?.onToggle ?? (selecting ? undefined : handleLongPress)
            }
          >
            {!entryImage && reserveThumbnailSpace ? (
              <View
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
              >
                <FoodThumbnail
                  image={null}
                  getImageSource={getImageSource}
                  size={56}
                  variant={thumbnailVariant}
                  showFallback
                />
              </View>
            ) : null}
            {selecting && (
              <View
                className={`h-5 w-5 rounded border items-center justify-center ${selection.selected ? 'border-accent-primary bg-accent-primary' : 'border-border-strong'}`}
              >
                {selection.selected && (
                  <Text
                    className="text-white text-xs font-bold"
                    importantForAccessibility="no"
                  >
                    ✓
                  </Text>
                )}
              </View>
            )}
            <View className="flex-1">
              <View className="flex-row flex-wrap items-baseline">
                <Text className="text-md text-text-primary" numberOfLines={1}>
                  {name}
                </Text>
                <Text className="text-sm text-text-secondary" numberOfLines={1}>
                  {' · '}
                  {entry.quantity} {entry.unit}
                </Text>
                {timeLabel && (
                  <Text
                    className="text-xs text-text-link ml-1.5"
                    numberOfLines={1}
                  >
                    {timeLabel}
                  </Text>
                )}
              </View>
              <AllergenBadges
                allergens={entry.allergens}
                traces={entry.traces}
              />
            </View>
          </TouchableOpacity>
          {canQuickAdjust && !selecting ? (
            <Button
              variant="ghost"
              onPress={() => onAdjustServing!(entry)}
              hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
              className="py-0 px-0"
              textClassName="text-sm text-text-secondary font-medium"
            >
              {`${roundedEnergy(nutrition.calories, energyUnit)} ${energyUnitLabel(energyUnit, t)} ▾`}
            </Button>
          ) : (
            <Text className="text-sm text-text-secondary font-medium mr-2">
              {roundedEnergy(nutrition.calories, energyUnit)}{' '}
              {energyUnitLabel(energyUnit, t)}
            </Text>
          )}
        </View>
      </ReanimatedSwipeable>
    </Animated.View>
  );
};

export default SwipeableFoodRow;
