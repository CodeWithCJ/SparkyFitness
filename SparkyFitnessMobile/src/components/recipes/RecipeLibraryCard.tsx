import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import { recipeTotalMinutes } from '@workspace/shared';
import type { Meal } from '../../types/meals';
import { mealToFoodInfo } from '../../types/foodInfo';
import { useProfile } from '../../hooks';
import { useEnergyUnit } from '../../hooks/useEnergyUnit';
import { deriveShareStatus } from '../../utils/shareStatus';
import { energyUnitLabel, roundedEnergy } from '../../utils/energyUnit';
import { primaryImageOf } from '../../utils/foodImages';
import { formatLocalizedNumber } from '../../localization';
import FoodThumbnail from '../FoodThumbnail';
import { useFoodImageSourceContext } from '../FoodImageSourceProvider';
import ShareStatusBadge from '../ShareStatusBadge';
import Icon from '../Icon';

interface RecipeLibraryCardProps {
  showRecipeBook: boolean;
  meal: Meal;
  onPress: () => void;
  isFavorite?: boolean;
}

function MacroChip({ label, color }: { label: string; color: string }) {
  return (
    <View
      className="rounded-md px-1.5 py-0.5"
      style={{ backgroundColor: `${color}22` }}
    >
      <Text className="text-xs font-semibold" style={{ color }}>
        {label}
      </Text>
    </View>
  );
}

/**
 * One recipe in the recipe library: photo with the yield, name, energy per
 * serving, time or description, and the macros per serving.
 */
export default function RecipeLibraryCard({
  meal,
  onPress,
  showRecipeBook,
  isFavorite = false,
}: RecipeLibraryCardProps) {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const { profile } = useProfile();
  const getImageSource = useFoodImageSourceContext();
  const [proteinColor, carbsColor, fatColor, goldColor, mutedColor] =
    useCSSVariable([
      '--color-macro-protein',
      '--color-macro-carbs',
      '--color-macro-fat',
      '--color-cat-amber',
      '--color-text-muted',
    ]) as [string, string, string, string, string];
  const perServing = useMemo(() => mealToFoodInfo(meal), [meal]);
  const status = deriveShareStatus(meal.user_id, meal.is_public, profile?.id);
  const totalMinutes = showRecipeBook ? recipeTotalMinutes(meal) : null;
  const servings = meal.total_servings || 1;

  const details = [
    totalMinutes !== null
      ? t('recipes.library.minutes', {
          defaultValue: '{{minutes}} min',
          minutes: totalMinutes,
        })
      : null,
    meal.description ||
      (showRecipeBook && meal.tags?.length ? meal.tags.join(', ') : null),
  ].filter((part): part is string => !!part);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className="mx-4 mb-3 flex-row items-center gap-3 rounded-xl bg-surface p-3 shadow-sm"
      style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
    >
      <View>
        <FoodThumbnail
          image={primaryImageOf(meal)}
          getImageSource={getImageSource}
          size={64}
          variant="meal"
        />
        <View className="absolute bottom-0 left-0 right-0 items-center rounded-b-lg bg-black/50 py-0.5">
          <Text className="text-[10px] font-semibold text-white">
            {t('recipes.library.servings', {
              defaultValue: '{{servings}} serv',
              count: servings,
              servings: formatLocalizedNumber(servings, {
                maximumFractionDigits: 1,
              }),
            })}
          </Text>
        </View>
      </View>

      <View className="flex-1 gap-1">
        <View className="flex-row items-center gap-1.5">
          <Text
            className="flex-shrink text-base font-semibold text-text-primary"
            numberOfLines={1}
          >
            {meal.name}
          </Text>
          <ShareStatusBadge status={status} />
          {isFavorite ? (
            <Icon
              name="star"
              size={14}
              color={goldColor}
              accessibilityLabel={t('foodSearch.accessibility.favorite', {
                defaultValue: 'Favorite',
              })}
            />
          ) : null}
        </View>
        {details.length > 0 ? (
          <Text className="text-sm text-text-secondary" numberOfLines={1}>
            {details.join(' · ')}
          </Text>
        ) : null}
        <View className="flex-row gap-1.5">
          <MacroChip
            label={t('recipes.library.protein', {
              defaultValue: 'P {{grams}}g',
              grams: perServing.protein,
            })}
            color={proteinColor}
          />
          <MacroChip
            label={t('recipes.library.carbs', {
              defaultValue: 'C {{grams}}g',
              grams: perServing.carbs,
            })}
            color={carbsColor}
          />
          <MacroChip
            label={t('recipes.library.fat', {
              defaultValue: 'F {{grams}}g',
              grams: perServing.fat,
            })}
            color={fatColor}
          />
        </View>
      </View>

      <View className="items-end">
        <Text className="text-base font-bold text-text-primary">
          {roundedEnergy(perServing.calories, energyUnit)}
        </Text>
        <Text className="text-xs text-text-muted">
          {energyUnitLabel(energyUnit, t)}
        </Text>
      </View>
      <Icon name="chevron-forward" size={16} color={mutedColor} />
    </Pressable>
  );
}
