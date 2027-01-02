import { formatWaterContainerPressLabel } from '@workspace/shared';
import { formatLocalizedNumber } from '../localization';
import type { WaterContainer } from '../types/measurements';
import { WATER_UNIT_LABELS, volumeFromMl } from './unitConversions';

export type PressLabelNumberFormatter = (
  value: number,
  options?: Intl.NumberFormatOptions
) => string;

export interface FormatContainerPressLabelOptions {
  perServing?: boolean;
  formatNumber?: PressLabelNumberFormatter;
}

/**
 * What one press of a water container or quick-add drink preset logs.
 *
 * Delegates shared linked-quantity, serving-size fallback, and per-serving
 * volume rules to `@workspace/shared` while applying mobile locale formatting
 * and unit labels.
 */
export function formatContainerPressLabel(
  container: Pick<
    WaterContainer,
    | 'volume'
    | 'unit'
    | 'linked_food_id'
    | 'linked_food_name'
    | 'linked_quantity'
    | 'linked_variant_serving_size'
    | 'linked_variant_serving_unit'
  > &
    Partial<Pick<WaterContainer, 'servings_per_container'>>,
  options: FormatContainerPressLabelOptions = {}
): string {
  const { perServing = false, formatNumber = formatLocalizedNumber } = options;

  return formatWaterContainerPressLabel(container, {
    perServing,
    convertMlToUnit: volumeFromMl,
    formatLinkedNumber: (value) =>
      formatNumber(value, { maximumFractionDigits: 2 }),
    formatVolumeNumber: (value, unit) => {
      const decimals = unit === 'liter' ? 2 : unit === 'oz' ? 1 : 0;
      return formatNumber(value, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      });
    },
    formatUnitLabel: (unit) => WATER_UNIT_LABELS[unit] ?? unit,
  });
}

export interface QuickAddPresetOption {
  id: number;
  name: string;
  pressLabel?: string;
}

/**
 * Builds the Dashboard quick-add drink tile label and amount.
 *
 * Always prefers the user's chosen container/preset name (`preset.name`) over
 * the linked food or meal name, so renaming a quick-add drink (e.g. a custom
 * "Test drink" linked to another food) is reflected on the Dashboard just like
 * in Water containers and the web app.
 */
export function buildQuickAddPresetOption(
  preset: Pick<
    WaterContainer,
    | 'id'
    | 'name'
    | 'volume'
    | 'unit'
    | 'linked_food_id'
    | 'linked_food_name'
    | 'linked_meal_id'
    | 'linked_meal_name'
    | 'linked_meal_serving_unit'
    | 'linked_quantity'
    | 'linked_variant_serving_size'
    | 'linked_variant_serving_unit'
  > &
    Partial<Pick<WaterContainer, 'servings_per_container'>>,
  formatNumber: PressLabelNumberFormatter = formatLocalizedNumber
): QuickAddPresetOption {
  const isLinked = Boolean(preset.linked_food_id || preset.linked_meal_id);
  const name =
    preset.name.trim() ||
    preset.linked_food_name ||
    preset.linked_meal_name ||
    '';

  if (!isLinked) {
    return {
      id: preset.id,
      name,
      pressLabel:
        formatContainerPressLabel(preset, {
          perServing: true,
          formatNumber,
        }) || undefined,
    };
  }

  const quantity = Number(preset.linked_quantity ?? 1);
  const unit = preset.linked_meal_id
    ? preset.linked_meal_serving_unit || 'serving'
    : preset.linked_variant_serving_unit || '';

  return {
    id: preset.id,
    name,
    pressLabel:
      unit && Number.isFinite(quantity) && quantity > 0
        ? `${formatNumber(quantity, { maximumFractionDigits: 2 })} ${unit}`
        : undefined,
  };
}
