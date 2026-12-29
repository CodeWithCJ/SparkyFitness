import React from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text, Pressable } from 'react-native';
import { useCSSVariable } from 'uniwind';
import type { FoodItem } from '../types/foods';
import { formatServingUnit } from '../utils/foodDetails';
import { useProfile } from '../hooks';
import { deriveShareStatus } from '../utils/shareStatus';
import ShareStatusBadge from './ShareStatusBadge';
import Icon from './Icon';
import AllergenBadges from './AllergenBadges';
import VerifiedBadge from './VerifiedBadge';
import AiEstimateBadge from './AiEstimateBadge';
import FoodThumbnail from './FoodThumbnail';
import { useFoodImageSourceContext } from './FoodImageSourceProvider';
import { primaryImageOf, usableFoodImages } from '../utils/foodImages';
import { useOpenLightbox } from './LightboxProvider';
import { energyUnitLabel, roundedEnergy } from '../utils/energyUnit';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { useFoodRowUnits } from '../hooks/useFoodRowUnits';
import FoodUnitsLine from './FoodUnitsLine';
import FoodSourceCredit from './FoodSourceCredit';

interface FoodLibraryRowProps {
  food: FoodItem;
  onPress?: () => void;
  showDivider?: boolean;
  // Marks the row with a gold star. Off by default so lists with no favorites
  // concept stay unadorned; the library screens opt in. Mirrors MealLibraryRow.
  isFavorite?: boolean;
}

const FoodLibraryRow: React.FC<FoodLibraryRowProps> = ({
  food,
  onPress,
  showDivider = false,
  isFavorite = false,
}) => {
  const { t } = useTranslation();
  const energyUnit = useEnergyUnit();
  const { profile } = useProfile();
  const status = deriveShareStatus(
    food.user_id,
    food.shared_with_public,
    profile?.id
  );
  // Gold, not accent: a passive indicator, not a tap target. See MealLibraryRow.
  const [goldColor] = useCSSVariable(['--color-cat-amber']) as [string];
  const getImageSource = useFoodImageSourceContext();
  // The other units the food offers, loaded once the row has settled.
  const units = useFoodRowUnits({ foodId: food.id });
  const images = usableFoodImages(food.images);
  const openLightbox = useOpenLightbox();
  const openImages =
    images.length > 0 ? () => openLightbox(images, 0, food.name) : undefined;

  // The thumbnail is a SIBLING of the row's pressable, never nested inside it:
  // a Pressable within a Pressable leaves both live, so a tap on the photo can
  // open the detail screen instead of the viewer. Mirrors the exercise rows.
  return (
    <View className={showDivider ? 'border-b border-border-subtle' : ''}>
      <View className="flex-row items-center">
        <View className="pl-4 py-3">
          <FoodThumbnail
            image={primaryImageOf(food)}
            getImageSource={getImageSource}
            size={40}
            onPress={openImages}
          />
        </View>
        <Pressable
          onPress={onPress}
          disabled={!onPress}
          className="flex-1 pr-4 py-3"
          style={({ pressed }) =>
            pressed && onPress ? { opacity: 0.7 } : null
          }
        >
          <View className="flex-row justify-between items-center">
            <View className="flex-1 mr-3">
              <View className="flex-row items-center gap-1.5">
                <Text
                  className="text-text-primary text-base font-medium flex-shrink"
                  numberOfLines={1}
                >
                  {food.name}
                </Text>
                {food.default_variant?.source === 'ai_estimate' ? (
                  <AiEstimateBadge style={{ marginLeft: 4 }} />
                ) : null}
                {food.provider_verified ? (
                  <VerifiedBadge size="sm" style={{ marginLeft: 4 }} />
                ) : null}
                {/* Icons center on the text's full line box (descender included),
                which reads ~1pt low against the visible letters; lift them. */}
                <ShareStatusBadge status={status} style={{ marginTop: -1 }} />
                {isFavorite && (
                  <Icon
                    name="star"
                    size={16}
                    color={goldColor}
                    style={{ marginTop: -1 }}
                    accessibilityLabel={t('foodSearch.accessibility.favorite', {
                      defaultValue: 'Favorite',
                    })}
                  />
                )}
              </View>
              {food.brand ? (
                <Text
                  className="text-text-secondary text-sm mt-0.5"
                  numberOfLines={1}
                >
                  {food.brand}
                </Text>
              ) : null}
              <AllergenBadges
                allergens={food.default_variant.allergens}
                traces={food.default_variant.traces}
              />
              {/* In this column, not the nutrient one: only here can a long
                units line wrap instead of running off the screen edge. */}
              <FoodUnitsLine
                units={units}
                defaultVariant={food.default_variant}
              />
            </View>
            <View className="items-end">
              <Text className="text-text-primary text-base font-semibold">
                {roundedEnergy(food.default_variant.calories, energyUnit)}{' '}
                {energyUnitLabel(energyUnit, t)}
              </Text>
              <Text className="text-text-secondary text-xs">
                {food.default_variant.serving_size}{' '}
                {formatServingUnit(food.default_variant.serving_unit)}
              </Text>
            </View>
          </View>
        </Pressable>
      </View>
      <FoodSourceCredit
        providerType={food.provider_type}
        className="pl-[68px] pr-4 pb-2"
      />
    </View>
  );
};

export default FoodLibraryRow;
